-- ==============================================================================
-- PER-USER AI KEYS, ASSISTANT TOOLS AND MCP ACCESS (idempotent)
-- ==============================================================================
-- Run in the Supabase SQL Editor AFTER ai_settings.sql. Safe to re-run.
--
-- What it adds:
--   * ai_user_credentials  each user's own API key per provider, encrypted in
--                          Supabase Vault; only the last four characters in clear
--   * ai_user_preferences  chosen model, MCP tool switches, approval, daily limit
--   * ai_app_config        whether the owner's keys are shared (off by default)
--   * ai_mcp_tokens        access tokens for MCP apps; only a SHA-256 is stored
--   * ai_actions           entries the AI proposed: pending, saved or discarded
--   * ai_user_* RPCs       called from the app, always for the signed-in user
--   * ai_service_* RPCs    called by Edge Functions with the service_role key
--
-- The rules live here, not in the Edge Functions, so the chat and MCP apps
-- share them: a tool only ever touches the given user's rows, a chat entry is
-- always a draft, and an MCP entry is a draft unless the user turned approval
-- off and the entry fits the daily limit.
-- ==============================================================================

begin;

-- ------------------------------------------------------------------------------
-- 1. TABLES (no client privileges: everything goes through the RPCs below)
-- ------------------------------------------------------------------------------
create table if not exists public.ai_user_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider public.ai_provider not null,
  vault_secret_id uuid,
  api_key_last4 text,
  enabled boolean not null default true,
  last_tested_at timestamptz,
  last_test_ok boolean,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_user_credentials_user_provider_key unique (user_id, provider)
);

create table if not exists public.ai_user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  -- Null follows the app default.
  model_id uuid references public.ai_models(id) on delete set null,
  mcp_tools jsonb not null default '{}'::jsonb,
  mcp_require_confirmation boolean not null default true,
  -- Most money MCP apps may record per day without approval; null = no limit.
  mcp_daily_limit numeric(12, 2) default 20000 check (mcp_daily_limit is null or mcp_daily_limit > 0),
  timezone text not null default 'Asia/Dhaka',
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_app_config (
  id boolean primary key default true check (id),
  shared_key_enabled boolean not null default false,
  shared_daily_requests integer not null default 50 check (shared_daily_requests between 1 and 10000),
  updated_at timestamptz not null default now()
);
insert into public.ai_app_config (id) values (true) on conflict do nothing;

create table if not exists public.ai_mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  token_hash text not null unique,
  last4 text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_used_at timestamptz
);
create index if not exists ai_mcp_tokens_user_idx on public.ai_mcp_tokens (user_id);

create table if not exists public.ai_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source text not null check (source in ('chat', 'mcp')),
  client_name text,
  payload jsonb not null,
  amount numeric(12, 2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending', 'saved', 'discarded')),
  -- True when saved without the user's approval; these count to the daily limit.
  auto_saved boolean not null default false,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists ai_actions_user_status_idx
  on public.ai_actions (user_id, status, created_at desc);

alter table public.ai_usage_events add column if not exists key_source text not null default 'shared';
alter table public.ai_usage_events drop constraint if exists ai_usage_events_key_source_check;
alter table public.ai_usage_events add constraint ai_usage_events_key_source_check
  check (key_source in ('own', 'shared'));

do $$
declare
  t text;
begin
  foreach t in array array['ai_user_credentials', 'ai_user_preferences', 'ai_app_config', 'ai_mcp_tokens', 'ai_actions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant all privileges on table public.%I to service_role', t);
  end loop;
end $$;

-- Deleting an account cascades here; its Vault secrets must go too.
create or replace function public.trg_delete_ai_user_secret()
returns trigger
language plpgsql
security definer
set search_path = public, vault
as $$
begin
  if old.vault_secret_id is not null then
    delete from vault.secrets where id = old.vault_secret_id;
  end if;
  return old;
end;
$$;

drop trigger if exists trg_delete_ai_user_secret on public.ai_user_credentials;
create trigger trg_delete_ai_user_secret
  after delete on public.ai_user_credentials
  for each row execute function public.trg_delete_ai_user_secret();

-- ------------------------------------------------------------------------------
-- 2. INTERNAL HELPERS
-- ------------------------------------------------------------------------------
create or replace function public.ai_require_user()
returns uuid
language plpgsql
stable
set search_path = public, auth
as $$
begin
  if auth.uid() is null then
    raise exception 'Please sign in again' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

create or replace function public.ai_default_mcp_tools()
returns jsonb
language sql
immutable
as $$
  select '{"list_accounts":true,"list_categories":true,"list_contacts":true,"get_summary":true,
           "search_transactions":true,"add_expense":true,"add_income":true,
           "transfer_money":false,"record_lend_borrow":false}'::jsonb;
$$;

create or replace function public.ai_user_today(p_user uuid)
returns date
language sql
stable
set search_path = public
as $$
  select (now() at time zone coalesce(
    (select timezone from public.ai_user_preferences where user_id = p_user), 'Asia/Dhaka'))::date;
$$;

-- Remembers the device timezone so "today" is the user's day. Unknown names are ignored.
create or replace function public.ai_set_timezone(p_user uuid, p_timezone text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(p_timezone, '') !~ '^[A-Za-z0-9_+/-]{1,64}$' then
    return;
  end if;
  begin
    perform now() at time zone p_timezone;
  exception when invalid_parameter_value then
    return;
  end;
  insert into public.ai_user_preferences (user_id, timezone) values (p_user, p_timezone)
  on conflict (user_id) do update set timezone = excluded.timezone, updated_at = now()
  where ai_user_preferences.timezone is distinct from excluded.timezone;
end;
$$;

-- Money the AI recorded today without approval.
create or replace function public.ai_auto_saved_today(p_user uuid)
returns numeric
language sql
stable
set search_path = public
as $$
  select coalesce(sum(a.amount), 0)
  from public.ai_actions a
  left join public.ai_user_preferences p on p.user_id = a.user_id
  where a.user_id = p_user and a.auto_saved and a.status = 'saved'
    and (a.resolved_at at time zone coalesce(p.timezone, 'Asia/Dhaka'))::date = public.ai_user_today(p_user);
$$;

create or replace function public.ai_action_json(a public.ai_actions)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'id', a.id, 'source', a.source, 'client_name', a.client_name,
    'status', a.status, 'auto_saved', a.auto_saved, 'created_at', a.created_at,
    'kind', a.payload->>'kind', 'amount', a.amount, 'title', a.payload->>'title',
    'date', a.payload->>'date', 'notes', a.payload->>'notes',
    'category_name', a.payload->>'category_name', 'account_name', a.payload->>'account_name',
    'to_account_name', a.payload->>'to_account_name', 'contact_name', a.payload->>'contact_name',
    'debt_type', a.payload->>'debt_type'
  );
$$;

-- Finds an account by ID, exact name, or a part of the name that matches only one.
create or replace function public.ai_find_account(p_user uuid, p_ref text)
returns public.accounts
language plpgsql
stable
set search_path = public
as $$
declare
  ref text := lower(btrim(coalesce(p_ref, '')));
  ids uuid[];
  rec public.accounts;
  names text;
begin
  if ref = '' then
    select * into rec from public.accounts
    where user_id = p_user and not is_archived
    order by is_default desc, created_at limit 1;
    if not found then
      raise exception 'You have no account yet. Create one in the app first.' using errcode = '22023';
    end if;
    return rec;
  end if;

  select array_agg(id) into ids from public.accounts
  where user_id = p_user and not is_archived and (id::text = ref or lower(btrim(name)) = ref);
  if ids is null then
    select array_agg(id) into ids from public.accounts
    where user_id = p_user and not is_archived and strpos(lower(name), ref) > 0;
  end if;
  if coalesce(cardinality(ids), 0) <> 1 then
    select string_agg(name || ' (id ' || id || ')', ', ' order by name) into names
    from public.accounts where user_id = p_user and not is_archived;
    raise exception '% account matches "%". Accounts: %',
      case when ids is null then 'No' else 'More than one' end, left(p_ref, 60), coalesce(names, 'none')
      using errcode = '22023';
  end if;
  select * into rec from public.accounts where id = ids[1];
  return rec;
end;
$$;

-- Null when no category was given. p_type null searches every category.
create or replace function public.ai_find_category(p_user uuid, p_ref text, p_type text)
returns public.categories
language plpgsql
stable
set search_path = public
as $$
declare
  ref text := lower(btrim(coalesce(p_ref, '')));
  ids uuid[];
  rec public.categories;
  names text;
begin
  if ref = '' then
    return null;
  end if;
  -- A user's own copy wins over a legacy shared row with the same name.
  select array_agg(id order by user_id nulls last) into ids from public.categories
  where (user_id = p_user or user_id is null)
    and (p_type is null or type is null or type in (p_type, 'both'))
    and (id::text = ref or lower(btrim(name)) = ref);
  if ids is null then
    select array_agg(id) into ids from public.categories
    where (user_id = p_user or user_id is null)
      and (p_type is null or type is null or type in (p_type, 'both'))
      and strpos(lower(name), ref) > 0;
    if cardinality(ids) > 1 then
      ids := null;
    end if;
  end if;
  if ids is null then
    select string_agg(distinct name, ', ') into names from public.categories
    where (user_id = p_user or user_id is null)
      and (p_type is null or type is null or type in (p_type, 'both'));
    raise exception 'No single category matches "%". Categories: %', left(p_ref, 60), coalesce(names, 'none')
      using errcode = '22023';
  end if;
  select * into rec from public.categories where id = ids[1];
  return rec;
end;
$$;

create or replace function public.ai_find_contact(p_user uuid, p_ref text)
returns public.contacts
language plpgsql
stable
set search_path = public
as $$
declare
  ref text := lower(btrim(coalesce(p_ref, '')));
  ids uuid[];
  rec public.contacts;
  names text;
begin
  if ref <> '' then
    select array_agg(id) into ids from public.contacts
    where user_id = p_user and (id::text = ref or lower(btrim(name)) = ref or phone = ref);
    if ids is null then
      select array_agg(id) into ids from public.contacts
      where user_id = p_user and strpos(lower(name), ref) > 0;
    end if;
  end if;
  if coalesce(cardinality(ids), 0) <> 1 then
    select string_agg(coalesce(nullif(name, ''), phone) || ' (id ' || id || ')', ', ' order by name) into names
    from (select * from public.contacts where user_id = p_user order by name limit 50) c;
    raise exception '% contact matches "%". New people are added in the app on Receivable & Payable. Contacts: %',
      case when ids is null then 'No' else 'More than one' end, left(coalesce(p_ref, ''), 60), coalesce(names, 'none')
      using errcode = '22023';
  end if;
  select * into rec from public.contacts where id = ids[1];
  return rec;
end;
$$;

-- Turns tool arguments into a fully resolved entry, or explains what is wrong.
create or replace function public.ai_prepare_action(p_user uuid, p_tool text, p_args jsonb)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  amt numeric;
  day date;
  today date := public.ai_user_today(p_user);
  acc public.accounts;
  dest public.accounts;
  cat public.categories;
  con public.contacts;
  con_name text;
  kind text;
  debt text;
  title text := nullif(left(btrim(coalesce(p_args->>'title', '')), 120), '');
  base jsonb;
begin
  if coalesce(p_args->>'amount', '') = '' then
    raise exception 'An amount is required' using errcode = '22023';
  end if;
  amt := round((p_args->>'amount')::numeric, 2);
  -- NaN and Infinity are valid numerics but never valid money.
  if not (amt > 0 and amt < 10000000000) then
    raise exception 'The amount must be greater than zero and below 10,000,000,000' using errcode = '22023';
  end if;

  day := coalesce(nullif(p_args->>'date', '')::date, today);
  if day < date '2000-01-01' or day > today + 366 then
    raise exception 'The date % is out of range. Today is %.', day, today using errcode = '22023';
  end if;

  base := jsonb_build_object('amount', amt, 'date', to_char(day, 'YYYY-MM-DD'),
    'notes', nullif(left(btrim(coalesce(p_args->>'notes', '')), 500), ''));

  if p_tool in ('add_expense', 'add_income') then
    kind := case when p_tool = 'add_income' then 'income' else 'expense' end;
    acc := public.ai_find_account(p_user, p_args->>'account');
    cat := public.ai_find_category(p_user, p_args->>'category', kind);
    return base || jsonb_build_object('kind', kind,
      'title', coalesce(title, cat.name, initcap(kind)),
      'account_id', acc.id, 'account_name', acc.name,
      'category_id', cat.id, 'category_name', cat.name);
  end if;

  if p_tool = 'transfer_money' then
    if coalesce(p_args->>'from_account', '') = '' or coalesce(p_args->>'to_account', '') = '' then
      raise exception 'Both from_account and to_account are required' using errcode = '22023';
    end if;
    acc := public.ai_find_account(p_user, p_args->>'from_account');
    dest := public.ai_find_account(p_user, p_args->>'to_account');
    if acc.id = dest.id then
      raise exception 'The two accounts must be different' using errcode = '22023';
    end if;
    return base || jsonb_build_object('kind', 'transfer', 'title', acc.name || ' to ' || dest.name,
      'account_id', acc.id, 'account_name', acc.name,
      'to_account_id', dest.id, 'to_account_name', dest.name);
  end if;

  if p_tool = 'record_lend_borrow' then
    debt := case p_args->>'direction'
      when 'lent' then 'receivable'
      when 'borrowed' then 'payable'
      when 'they_repaid' then 'receivable_payment'
      when 'i_repaid' then 'payable_payment' end;
    if debt is null then
      raise exception 'direction must be lent, borrowed, they_repaid or i_repaid' using errcode = '22023';
    end if;
    con := public.ai_find_contact(p_user, p_args->>'contact');
    con_name := coalesce(nullif(con.name, ''), con.phone);
    acc := public.ai_find_account(p_user, p_args->>'account');
    return base || jsonb_build_object('kind', 'debt', 'debt_type', debt,
      'title', coalesce(title, case debt
        when 'receivable' then 'Lent to '
        when 'payable' then 'Borrowed from '
        when 'receivable_payment' then 'Repayment from '
        else 'Repayment to ' end || con_name),
      'contact_id', con.id, 'contact_name', con_name,
      'account_id', acc.id, 'account_name', acc.name);
  end if;

  raise exception 'Unknown tool' using errcode = '22023';
end;
$$;

-- Writes a prepared entry to the ledger as the given user.
create or replace function public.ai_execute_action(p_user uuid, p_payload jsonb)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  result jsonb;
begin
  -- The ledger RPCs act for auth.uid(). Edge Functions call as service_role,
  -- so take the user's identity for the rest of this transaction.
  if auth.uid() is distinct from p_user then
    perform set_config('request.jwt.claim.sub', p_user::text, true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  end if;

  if p_payload->>'kind' in ('expense', 'income') then
    if not exists (select 1 from public.accounts
                   where id = (p_payload->>'account_id')::uuid and user_id = p_user and not is_archived) then
      raise exception 'That account no longer exists' using errcode = '22023';
    end if;
    insert into public.expenses (user_id, account_id, category_id, title, amount, type, date, notes, currency)
    values (p_user, (p_payload->>'account_id')::uuid, (p_payload->>'category_id')::uuid,
            p_payload->>'title', (p_payload->>'amount')::numeric, p_payload->>'kind',
            (p_payload->>'date')::date, p_payload->>'notes', 'BDT');
    return;
  elsif p_payload->>'kind' = 'transfer' then
    result := public.transfer_between_accounts(
      (p_payload->>'account_id')::uuid, (p_payload->>'to_account_id')::uuid,
      (p_payload->>'amount')::numeric, p_payload->>'notes', (p_payload->>'date')::date)::jsonb;
  elsif p_payload->>'kind' = 'debt' then
    result := public.record_debt_transaction(
      (p_payload->>'contact_id')::uuid, (p_payload->>'account_id')::uuid,
      (p_payload->>'amount')::numeric, p_payload->>'debt_type', p_payload->>'title',
      p_payload->>'notes', (p_payload->>'date')::date)::jsonb;
  else
    raise exception 'Unknown entry type' using errcode = '22023';
  end if;

  if coalesce((result->>'success')::boolean, false) is not true then
    raise exception '%', coalesce(result->>'error', 'The entry could not be saved') using errcode = '22023';
  end if;
end;
$$;

-- ------------------------------------------------------------------------------
-- 3. READ TOOLS
-- ------------------------------------------------------------------------------
create or replace function public.ai_read_tool(p_user uuid, p_tool text, p_args jsonb)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  today date := public.ai_user_today(p_user);
  d_from date := nullif(p_args->>'start_date', '')::date;
  d_to date := nullif(p_args->>'end_date', '')::date;
  q text := lower(btrim(coalesce(p_args->>'query', '')));
  kind text := nullif(p_args->>'type', '');
  acc_id uuid;
  cat_id uuid;
  row_limit integer;
  result jsonb;
begin
  if p_tool = 'list_accounts' then
    select jsonb_build_object('currency', 'BDT', 'total_balance', coalesce(sum(current_balance), 0),
      'accounts', coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'type', type,
        'balance', current_balance, 'is_default', is_default) order by is_default desc, name), '[]'::jsonb))
    into result
    from public.accounts where user_id = p_user and not is_archived;
    return result;
  end if;

  if p_tool = 'list_categories' then
    select jsonb_build_object('categories', coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'name', name, 'type', type,
      'monthly_limit', nullif(monthly_limit, 0)) order by type, name), '[]'::jsonb))
    into result
    from public.categories
    where (user_id = p_user or user_id is null) and (kind is null or type in (kind, 'both'));
    return result;
  end if;

  if p_tool = 'list_contacts' then
    select jsonb_build_object('currency', 'BDT', 'contacts', coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', coalesce(nullif(c.name, ''), c.phone),
      'they_owe_me', c.receivable, 'i_owe_them', c.payable) order by c.name), '[]'::jsonb))
    into result
    from (
      select ct.id, ct.name, ct.phone,
        coalesce(sum(case e.debt_type when 'receivable' then abs(e.amount)
                                      when 'receivable_payment' then -abs(e.amount) end), 0) as receivable,
        coalesce(sum(case e.debt_type when 'payable' then abs(e.amount)
                                      when 'payable_payment' then -abs(e.amount) end), 0) as payable
      from public.contacts ct
      left join public.expenses e on e.contact_id = ct.id and e.user_id = p_user
      where ct.user_id = p_user
      group by ct.id
      order by ct.name
      limit 200
    ) c;
    return result;
  end if;

  if d_from is not null and d_to is not null and d_from > d_to then
    raise exception 'start_date must not be after end_date' using errcode = '22023';
  end if;
  if p_args->>'account' is not null and p_args->>'account' <> '' then
    acc_id := (public.ai_find_account(p_user, p_args->>'account')).id;
  end if;

  if p_tool = 'get_summary' then
    d_from := coalesce(d_from, date_trunc('month', coalesce(d_to, today))::date);
    d_to := coalesce(d_to, greatest(d_from, (date_trunc('month', today) + interval '1 month - 1 day')::date));
    -- Same rule as the Reports screen: transfers, balance adjustments and
    -- lending/borrowing move money but are neither income nor spending.
    with rows as (
      select e.date, abs(e.amount) as amount,
        (e.type = 'income' or e.entry_type = 'credit') as is_income,
        coalesce(c.name, 'Uncategorized') as category
      from public.expenses e
      left join public.categories c on c.id = e.category_id
      where e.user_id = p_user and e.date between d_from and d_to
        and (acc_id is null or e.account_id = acc_id)
        and e.type <> 'transfer' and e.transfer_group_id is null and e.debt_type is null
        and coalesce(e.entry_type, '') not in ('transfer_in', 'transfer_out', 'adjustment')
        and e.title not ilike 'transfer to%' and e.title not ilike 'transfer from%'
    ), by_cat as (
      select is_income, category, sum(amount) as total, count(*) as entries from rows group by 1, 2
    ), by_month as (
      select to_char(date, 'YYYY-MM') as month,
        coalesce(sum(amount) filter (where is_income), 0) as income,
        coalesce(sum(amount) filter (where not is_income), 0) as spent
      from rows group by 1
    )
    select jsonb_build_object(
      'currency', 'BDT', 'start_date', d_from, 'end_date', d_to,
      'total_income', (select coalesce(sum(amount) filter (where is_income), 0) from rows),
      'total_spent', (select coalesce(sum(amount) filter (where not is_income), 0) from rows),
      'net', (select coalesce(sum(case when is_income then amount else -amount end), 0) from rows),
      'entries', (select count(*) from rows),
      'spending_by_category', (select coalesce(jsonb_agg(jsonb_build_object(
        'category', category, 'total', total, 'entries', entries) order by total desc), '[]'::jsonb)
        from by_cat where not is_income),
      'income_by_category', (select coalesce(jsonb_agg(jsonb_build_object(
        'category', category, 'total', total, 'entries', entries) order by total desc), '[]'::jsonb)
        from by_cat where is_income),
      'by_month', (select coalesce(jsonb_agg(jsonb_build_object(
        'month', month, 'income', income, 'spent', spent) order by month), '[]'::jsonb) from by_month)
    ) into result;
    return result;
  end if;

  if p_tool = 'search_transactions' then
    if p_args->>'category' is not null and p_args->>'category' <> '' then
      cat_id := (public.ai_find_category(p_user, p_args->>'category', null)).id;
    end if;
    row_limit := least(greatest(coalesce(nullif(p_args->>'limit', '')::numeric, 20), 1), 50)::integer;
    with rows as (
      select e.*, c.name as category_name, a.name as account_name
      from public.expenses e
      left join public.categories c on c.id = e.category_id
      left join public.accounts a on a.id = e.account_id
      where e.user_id = p_user
        and (kind is null or e.type = kind)
        and (acc_id is null or e.account_id = acc_id)
        and (cat_id is null or e.category_id = cat_id)
        and (d_from is null or e.date >= d_from)
        and (d_to is null or e.date <= d_to)
        and (nullif(p_args->>'min_amount', '') is null or abs(e.amount) >= (p_args->>'min_amount')::numeric)
        and (nullif(p_args->>'max_amount', '') is null or abs(e.amount) <= (p_args->>'max_amount')::numeric)
        and (q = '' or strpos(lower(e.title), q) > 0 or strpos(lower(coalesce(e.notes, '')), q) > 0
             or strpos(lower(coalesce(c.name, '')), q) > 0)
    ), page as (
      select * from rows order by date desc, created_at desc, id limit row_limit
    )
    select jsonb_build_object('currency', 'BDT',
      'total_matches', (select count(*) from rows),
      'transactions', coalesce((select jsonb_agg(jsonb_build_object(
        'date', date, 'title', title, 'amount', abs(amount), 'type', type, 'entry_type', entry_type,
        'debt_type', debt_type, 'category', category_name, 'account', account_name, 'notes', left(notes, 200))
        order by date desc, created_at desc, id) from page), '[]'::jsonb))
    into result;
    return result;
  end if;

  raise exception 'Unknown tool' using errcode = '22023';
end;
$$;

-- ------------------------------------------------------------------------------
-- 4. SERVICE RPCs (Edge Functions only)
-- ------------------------------------------------------------------------------
-- Runs one tool. Returns { ok, data } or { ok: false, error } so a model can
-- correct itself; a failed tool never leaves a partial write behind.
create or replace function public.ai_service_call_tool(
  p_user uuid, p_tool text, p_args jsonb, p_source text, p_client_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  args jsonb := case when jsonb_typeof(p_args) = 'object' then p_args else '{}'::jsonb end;
  prefs public.ai_user_preferences;
  act public.ai_actions;
  payload jsonb;
  auto boolean := false;
  over_limit boolean := false;
  message text;
begin
  if p_source not in ('chat', 'mcp') then
    raise exception 'Unknown source' using errcode = '22023';
  end if;

  if p_source = 'mcp' then
    if public.ai_default_mcp_tools() -> p_tool is null then
      return jsonb_build_object('ok', false, 'error', 'Unknown tool');
    end if;
    insert into public.ai_user_preferences (user_id) values (p_user) on conflict do nothing;
    -- The lock makes parallel calls count against the daily limit one by one.
    select * into prefs from public.ai_user_preferences where user_id = p_user for update;
    if not coalesce(((public.ai_default_mcp_tools() || prefs.mcp_tools)->>p_tool)::boolean, false) then
      return jsonb_build_object('ok', false, 'error',
        'The user turned this tool off. It can be turned on in the app under AI Tools & MCP.');
    end if;
  end if;

  if p_tool in ('list_accounts', 'list_categories', 'list_contacts', 'get_summary', 'search_transactions') then
    return jsonb_build_object('ok', true, 'data', public.ai_read_tool(p_user, p_tool, args));
  end if;

  -- Chat only: drops a draft that a corrected one replaces.
  if p_tool = 'discard_draft' and p_source = 'chat' then
    update public.ai_actions set status = 'discarded', resolved_at = now()
    where id = (args->>'draft_id')::uuid and user_id = p_user and source = 'chat' and status = 'pending'
    returning * into act;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'That draft is not waiting any more');
    end if;
    return jsonb_build_object('ok', true, 'action', public.ai_action_json(act),
      'data', jsonb_build_object('status', 'discarded'));
  end if;

  payload := public.ai_prepare_action(p_user, p_tool, args);

  if p_source = 'mcp' and not prefs.mcp_require_confirmation then
    over_limit := prefs.mcp_daily_limit is not null
      and public.ai_auto_saved_today(p_user) + (payload->>'amount')::numeric > prefs.mcp_daily_limit;
    auto := not over_limit;
  end if;

  if not auto and (select count(*) from public.ai_actions where user_id = p_user and status = 'pending') >= 50 then
    return jsonb_build_object('ok', false, 'error',
      'Too many entries are already waiting. The user must save or discard them in the app first.');
  end if;

  insert into public.ai_actions (user_id, source, client_name, payload, amount, status, auto_saved, resolved_at)
  values (p_user, p_source, left(p_client_name, 60), payload, (payload->>'amount')::numeric,
          case when auto then 'saved' else 'pending' end, auto, case when auto then now() end)
  returning * into act;

  if auto then
    perform public.ai_execute_action(p_user, payload);
    message := 'Saved to the ledger.';
  elsif p_source = 'chat' then
    message := 'Draft created, NOT saved. The app shows it to the user with Save and Discard buttons.';
  else
    message := case when over_limit then 'This goes over the user''s daily limit, so it is' else 'It is' end
      || ' NOT saved yet. The user must approve it in the Expense Tracker app under AI Tools & MCP.';
  end if;

  return jsonb_build_object('ok', true, 'action', public.ai_action_json(act),
    'data', jsonb_build_object('status', act.status, 'message', message, 'entry', public.ai_action_json(act)));
exception
  when invalid_parameter_value or invalid_text_representation or invalid_datetime_format
    or datetime_field_overflow or numeric_value_out_of_range or insufficient_privilege then
    return jsonb_build_object('ok', false, 'error', sqlerrm);
end;
$$;

create or replace function public.ai_service_set_timezone(p_user uuid, p_timezone text)
returns date
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.ai_set_timezone(p_user, p_timezone);
  return public.ai_user_today(p_user);
end;
$$;

create or replace function public.ai_service_user_provider_key(p_user uuid, p_provider public.ai_provider)
returns text
language sql
stable
security definer
set search_path = public, vault
as $$
  select ds.decrypted_secret
  from public.ai_user_credentials c
  join vault.decrypted_secrets ds on ds.id = c.vault_secret_id
  where c.user_id = p_user and c.provider = p_provider and c.enabled;
$$;

create or replace function public.ai_service_record_user_test(p_user uuid, p_provider public.ai_provider, p_ok boolean)
returns void
language sql
security definer
set search_path = public
as $$
  update public.ai_user_credentials set last_tested_at = now(), last_test_ok = p_ok
  where user_id = p_user and provider = p_provider;
$$;

-- Which model and whose key a user's request uses, without the key:
--   1. the chosen model with the user's own key
--   2. the chosen model with the owner's key, when sharing is on
--   3. the user's own key with that provider's default model
--   4. the app default with the owner's key, when sharing is on
create or replace function public.ai_pick_model(p_user uuid)
returns table (model_uuid uuid, key_source text)
language sql
stable
security definer
set search_path = public, vault
as $$
  with sharing as (
    select shared_key_enabled as on_ from public.ai_app_config
  ), candidates as (
    select m.*, coalesce(m.id = p.model_id, false) as chosen,
      exists (select 1 from public.ai_user_credentials c
              join vault.decrypted_secrets ds on ds.id = c.vault_secret_id
              where c.user_id = p_user and c.provider = m.provider and c.enabled
                and ds.decrypted_secret is not null) as own,
      coalesce((select on_ from sharing), false) and exists (
              select 1 from public.ai_credentials c
              join vault.decrypted_secrets ds on ds.id = c.vault_secret_id
              where c.provider = m.provider and c.enabled and ds.decrypted_secret is not null) as shared
    from public.ai_models m
    left join public.ai_user_preferences p on p.user_id = p_user
    where m.enabled
  ), ranked as (
    select id, 'own' as source, 1 as rank, is_default, created_at from candidates where chosen and own
    union all
    select id, 'shared', 2, is_default, created_at from candidates where chosen and shared
    union all
    select id, 'own', 3, is_default, created_at from candidates where own and (is_default or is_provider_default)
    union all
    select id, 'shared', 4, is_default, created_at from candidates where shared and is_default
  )
  select id, source from ranked order by rank, is_default desc, created_at, id limit 1;
$$;

-- { provider, model_id, display_name, key_source, api_key } or { error }.
create or replace function public.ai_service_user_runtime(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, vault
as $$
declare
  pick record;
  m public.ai_models;
  secret text;
  used integer;
begin
  select * into pick from public.ai_pick_model(p_user);
  if not found then
    return jsonb_build_object('error', 'no_key');
  end if;
  select * into m from public.ai_models where id = pick.model_uuid;

  if pick.key_source = 'own' then
    secret := public.ai_service_user_provider_key(p_user, m.provider);
  else
    select count(*) into used from public.ai_usage_events
    where user_id = p_user and key_source = 'shared' and created_at > now() - interval '24 hours';
    if used >= (select shared_daily_requests from public.ai_app_config) then
      return jsonb_build_object('error', 'shared_limit');
    end if;
    secret := public.ai_service_get_provider_key(m.provider);
  end if;

  return jsonb_build_object('provider', m.provider, 'model_id', m.model_id,
    'display_name', m.display_name, 'key_source', pick.key_source, 'api_key', secret);
end;
$$;

create or replace function public.ai_service_log_usage(
  p_user uuid, p_provider public.ai_provider, p_model_id text, p_feature text,
  p_key_source text, p_input_tokens bigint, p_output_tokens bigint, p_ok boolean
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.ai_usage_events
    (user_id, provider, model_id, feature, key_source, input_tokens, output_tokens, cost_usd, ok)
  select p_user, p_provider, p_model_id, left(p_feature, 60), p_key_source,
    greatest(p_input_tokens, 0), greatest(p_output_tokens, 0),
    round(coalesce((select (greatest(p_input_tokens, 0) * m.input_price_per_mtok
                          + greatest(p_output_tokens, 0) * m.output_price_per_mtok) / 1000000
                    from public.ai_models m
                    where m.provider = p_provider and m.model_id = p_model_id), 0), 6),
    p_ok;
$$;

-- The user behind an MCP token and the tools they allow, or null.
create or replace function public.ai_service_mcp_session(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.ai_mcp_tokens;
begin
  update public.ai_mcp_tokens set last_used_at = now()
  where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') and expires_at > now()
  returning * into t;
  if not found then
    return null;
  end if;
  return jsonb_build_object('user_id', t.user_id, 'token_id', t.id, 'name', t.name,
    'today', public.ai_user_today(t.user_id),
    'tools', public.ai_default_mcp_tools() || coalesce(
      (select mcp_tools from public.ai_user_preferences where user_id = t.user_id), '{}'::jsonb));
end;
$$;

-- ------------------------------------------------------------------------------
-- 5. USER RPCs: own keys and model
-- ------------------------------------------------------------------------------
create or replace function public.ai_user_get_settings()
returns jsonb
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  uid uuid := public.ai_require_user();
begin
  return jsonb_build_object(
    'providers', (
      select jsonb_agg(jsonb_build_object(
        'provider', p.provider,
        'configured', c.vault_secret_id is not null,
        'last4', c.api_key_last4,
        'enabled', coalesce(c.enabled, true),
        'readable', c.vault_secret_id is null or ds.decrypted_secret is not null,
        'usable', ds.decrypted_secret is not null and coalesce(c.enabled, true),
        'last_tested_at', c.last_tested_at,
        'last_test_ok', c.last_test_ok) order by p.ord)
      from unnest(enum_range(null::public.ai_provider)) with ordinality as p(provider, ord)
      left join public.ai_user_credentials c on c.provider = p.provider and c.user_id = uid
      left join vault.decrypted_secrets ds on ds.id = c.vault_secret_id),
    'models', (
      select coalesce(jsonb_agg(public.ai_model_json(m) order by m.provider, m.created_at, m.id), '[]'::jsonb)
      from public.ai_models m where m.enabled),
    'selected_model_id', (select model_id from public.ai_user_preferences where user_id = uid),
    'active', (
      select jsonb_build_object('id', m.id, 'provider', m.provider, 'display_name', m.display_name,
                                'key_source', a.key_source)
      from public.ai_pick_model(uid) a join public.ai_models m on m.id = a.model_uuid),
    'shared_key', (select jsonb_build_object('enabled', shared_key_enabled, 'daily_requests', shared_daily_requests)
                   from public.ai_app_config),
    'usage_30d', (
      select jsonb_build_object('requests', count(*), 'cost_usd', coalesce(sum(cost_usd), 0)::text)
      from public.ai_usage_events
      where user_id = uid and key_source = 'own' and created_at > now() - interval '30 days')
  );
end;
$$;

-- A key left null is kept. Keys can be replaced or cleared but never read back.
create or replace function public.ai_user_update_provider(
  p_provider public.ai_provider,
  p_api_key text default null,
  p_clear_api_key boolean default false,
  p_enabled boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  uid uuid := public.ai_require_user();
  api_key text := nullif(btrim(coalesce(p_api_key, '')), '');
  clearing boolean := coalesce(p_clear_api_key, false);
  cred public.ai_user_credentials;
  secret_id uuid;
begin
  if api_key is not null and clearing then
    raise exception 'Cannot set and clear the key together' using errcode = '22023';
  end if;
  if api_key is not null and (char_length(api_key) > 512 or api_key !~ (case p_provider
      when 'ANTHROPIC' then '^sk-ant-[A-Za-z0-9_-]{20,}$'
      when 'OPENAI' then '^sk-[A-Za-z0-9_-]{20,}$'
      else '^[A-Za-z0-9._-]{20,}$' end)
      or (p_provider = 'OPENAI' and api_key like 'sk-ant-%')) then
    raise exception 'This does not look like a key for this provider' using errcode = '22023';
  end if;

  insert into public.ai_user_credentials (user_id, provider) values (uid, p_provider)
  on conflict (user_id, provider) do nothing;
  select * into cred from public.ai_user_credentials
  where user_id = uid and provider = p_provider for update;
  secret_id := cred.vault_secret_id;

  if api_key is not null then
    if secret_id is not null and exists (select 1 from vault.secrets where id = secret_id) then
      perform vault.update_secret(secret_id, api_key);
    else
      secret_id := vault.create_secret(api_key, 'ai_user_credentials:' || cred.id || ':api_key',
        'A user''s own AI provider key (managed by ai_user_update_provider)');
    end if;
  elsif clearing then
    delete from vault.secrets where id = secret_id;
    secret_id := null;
  end if;

  update public.ai_user_credentials set
    vault_secret_id = secret_id,
    api_key_last4 = case when api_key is not null then right(api_key, 4) when clearing then null else api_key_last4 end,
    last_tested_at = case when api_key is not null or clearing then null else last_tested_at end,
    last_test_ok = case when api_key is not null or clearing then null else last_test_ok end,
    -- Saving a key means the user wants to use it.
    enabled = coalesce(p_enabled, api_key is not null or enabled),
    updated_at = now()
  where id = cred.id;

  return public.ai_user_get_settings();
end;
$$;

-- Null goes back to the app default.
create or replace function public.ai_user_set_model(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := public.ai_require_user();
begin
  if p_id is not null and not exists (select 1 from public.ai_models where id = p_id and enabled) then
    raise exception 'This model is not available' using errcode = '22023';
  end if;
  insert into public.ai_user_preferences (user_id, model_id) values (uid, p_id)
  on conflict (user_id) do update set model_id = excluded.model_id, updated_at = now();
  return public.ai_user_get_settings();
end;
$$;

create or replace function public.ai_admin_set_shared_key(p_enabled boolean, p_daily_requests integer default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  actor uuid := public.ai_require_admin();
begin
  update public.ai_app_config set
    shared_key_enabled = coalesce(p_enabled, shared_key_enabled),
    shared_daily_requests = coalesce(p_daily_requests, shared_daily_requests),
    updated_at = now();
  perform public.ai_audit(actor, 'ai_settings.shared_key', 'ai_app_config', null,
    jsonb_build_object('enabled', p_enabled, 'daily_requests', p_daily_requests));
  return public.ai_user_get_settings();
end;
$$;

-- ------------------------------------------------------------------------------
-- 6. USER RPCs: MCP settings, tokens and approvals
-- ------------------------------------------------------------------------------
create or replace function public.ai_user_get_mcp()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := public.ai_require_user();
  prefs public.ai_user_preferences;
begin
  insert into public.ai_user_preferences (user_id) values (uid) on conflict do nothing;
  select * into prefs from public.ai_user_preferences where user_id = uid;
  return jsonb_build_object(
    'tools', public.ai_default_mcp_tools() || prefs.mcp_tools,
    'require_confirmation', prefs.mcp_require_confirmation,
    'daily_limit', prefs.mcp_daily_limit,
    'auto_saved_today', public.ai_auto_saved_today(uid),
    'tokens', (
      select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'last4', last4,
        'created_at', created_at, 'expires_at', expires_at, 'last_used_at', last_used_at,
        'expired', expires_at <= now()) order by created_at desc), '[]'::jsonb)
      from public.ai_mcp_tokens where user_id = uid),
    'pending', (
      select coalesce(jsonb_agg(public.ai_action_json(a) order by a.created_at desc), '[]'::jsonb)
      from public.ai_actions a where a.user_id = uid and a.status = 'pending')
  );
end;
$$;

-- p_changes may hold: tools (object of tool -> boolean), require_confirmation,
-- daily_limit (null = no limit).
create or replace function public.ai_user_update_mcp(p_changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := public.ai_require_user();
begin
  if coalesce(jsonb_typeof(p_changes), '') <> 'object' then
    raise exception 'Provide at least one setting to change' using errcode = '22023';
  end if;
  if p_changes ? 'tools' and (jsonb_typeof(p_changes->'tools') <> 'object' or exists (
      select 1 from jsonb_each(case when jsonb_typeof(p_changes->'tools') = 'object'
                                    then p_changes->'tools' else '{}'::jsonb end) t
      where jsonb_typeof(t.value) <> 'boolean' or not public.ai_default_mcp_tools() ? t.key)) then
    raise exception 'Unknown tool setting' using errcode = '22023';
  end if;
  if p_changes ? 'require_confirmation' and jsonb_typeof(p_changes->'require_confirmation') <> 'boolean' then
    raise exception 'require_confirmation must be true or false' using errcode = '22023';
  end if;

  insert into public.ai_user_preferences (user_id) values (uid) on conflict do nothing;
  update public.ai_user_preferences set
    mcp_tools = mcp_tools || coalesce(p_changes->'tools', '{}'::jsonb),
    mcp_require_confirmation = coalesce((p_changes->>'require_confirmation')::boolean, mcp_require_confirmation),
    mcp_daily_limit = case when p_changes ? 'daily_limit' then (p_changes->>'daily_limit')::numeric else mcp_daily_limit end,
    updated_at = now()
  where user_id = uid;
  return public.ai_user_get_mcp();
end;
$$;

-- The only time the full token is returned.
create or replace function public.ai_user_create_mcp_token(
  p_name text, p_days integer default 90, p_timezone text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := public.ai_require_user();
  -- Two random UUIDs: 244 random bits.
  token text := 'etk_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 60 then
    raise exception 'Give the app a name of up to 60 characters' using errcode = '22023';
  end if;
  if coalesce(p_days, 0) not between 1 and 365 then
    raise exception 'A token can last from 1 to 365 days' using errcode = '22023';
  end if;
  if (select count(*) from public.ai_mcp_tokens where user_id = uid) >= 10 then
    raise exception 'You already have 10 connected apps. Remove one first.' using errcode = '22023';
  end if;
  perform public.ai_set_timezone(uid, p_timezone);
  insert into public.ai_mcp_tokens (user_id, name, token_hash, last4, expires_at)
  values (uid, btrim(p_name), encode(sha256(convert_to(token, 'UTF8')), 'hex'), right(token, 4),
          now() + make_interval(days => p_days));
  return jsonb_build_object('token', token);
end;
$$;

create or replace function public.ai_user_revoke_mcp_token(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.ai_mcp_tokens where id = p_id and user_id = public.ai_require_user();
end;
$$;

-- Saves or discards a pending entry. Repeating the call is safe: an entry that
-- was already handled is returned unchanged, so it can never be saved twice.
create or replace function public.ai_user_resolve_action(p_id uuid, p_approve boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := public.ai_require_user();
  act public.ai_actions;
begin
  select * into act from public.ai_actions where id = p_id and user_id = uid for update;
  if not found then
    raise exception 'This entry no longer exists' using errcode = 'P0002';
  end if;
  if act.status = 'pending' then
    if p_approve is true then
      perform public.ai_execute_action(uid, act.payload);
    end if;
    update public.ai_actions
    set status = case when p_approve is true then 'saved' else 'discarded' end, resolved_at = now()
    where id = p_id returning * into act;
  end if;
  return public.ai_action_json(act);
end;
$$;

-- ------------------------------------------------------------------------------
-- 7. FUNCTION GRANTS
-- ------------------------------------------------------------------------------
do $$
declare
  fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (
        'trg_delete_ai_user_secret', 'ai_require_user', 'ai_default_mcp_tools', 'ai_user_today', 'ai_set_timezone',
        'ai_auto_saved_today', 'ai_action_json', 'ai_find_account', 'ai_find_category', 'ai_find_contact',
        'ai_prepare_action', 'ai_execute_action', 'ai_read_tool', 'ai_pick_model',
        'ai_service_call_tool', 'ai_service_set_timezone', 'ai_service_user_provider_key',
        'ai_service_record_user_test', 'ai_service_user_runtime', 'ai_service_log_usage', 'ai_service_mcp_session',
        'ai_user_get_settings', 'ai_user_update_provider', 'ai_user_set_model', 'ai_admin_set_shared_key',
        'ai_user_get_mcp', 'ai_user_update_mcp', 'ai_user_create_mcp_token', 'ai_user_revoke_mcp_token',
        'ai_user_resolve_action')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', fn);
  end loop;

  -- Signed-in users: each function acts for auth.uid() only.
  for fn in
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (
        'ai_user_get_settings', 'ai_user_update_provider', 'ai_user_set_model', 'ai_admin_set_shared_key',
        'ai_user_get_mcp', 'ai_user_update_mcp', 'ai_user_create_mcp_token', 'ai_user_revoke_mcp_token',
        'ai_user_resolve_action')
  loop
    execute format('grant execute on function %s to authenticated', fn);
  end loop;

  -- Edge Functions only: these take a user ID or return secrets.
  for fn in
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (
        'ai_service_call_tool', 'ai_service_set_timezone', 'ai_service_user_provider_key',
        'ai_service_record_user_test', 'ai_service_user_runtime', 'ai_service_log_usage', 'ai_service_mcp_session')
  loop
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;

commit;
