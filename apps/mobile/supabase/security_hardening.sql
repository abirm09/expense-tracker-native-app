-- ==============================================================================
-- SECURITY HARDENING (idempotent)
-- ==============================================================================
-- Run in the Supabase SQL Editor AFTER schema.sql, multiuser_migration.sql and
-- fix_multiuser_queries.sql. Safe to run more than once.
--
-- Fixes:
--  1. `pin_hash` was readable by the signed-in user (select * and the
--     ensure_user_profile() payload). A bcrypt hash of a 5-digit PIN can be
--     brute-forced offline in minutes. Users could also write has_pin /
--     pin_enabled / pin_hash directly, bypassing disable_user_pin().
--  2. verify_user_pin() / disable_user_pin() allowed unlimited guesses.
--  3. Any user could call seed_default_*_for_user(<someone else's id>) and
--     insert rows into another account.
--  4. Transactions could reference another user's account, category or
--     contact (RLS only checked expenses.user_id). Budgets likewise.
--  5. Moving a transaction off an account (account_id -> NULL) did not
--     recalculate the old account's balance (`x != NULL` is NULL, not true).
-- ==============================================================================

begin;

-- ------------------------------------------------------------------------------
-- 1. PROFILES: column-level privileges, PIN state only through RPCs
-- ------------------------------------------------------------------------------
alter table public.profiles add column if not exists pin_failed_attempts integer not null default 0;
alter table public.profiles add column if not exists pin_locked_until timestamptz;

revoke all on table public.profiles from anon;
revoke all on table public.profiles from authenticated;

grant select (id, email, full_name, avatar_url, currency, has_pin, pin_enabled, created_at, updated_at)
  on public.profiles to authenticated;
grant insert (id, email, full_name, avatar_url, currency)
  on public.profiles to authenticated;
grant update (full_name, avatar_url, currency, updated_at)
  on public.profiles to authenticated;
grant all privileges on table public.profiles to service_role;

-- Never return pin_hash (or attempt counters) to the client.
create or replace function public.profile_public_json(prof public.profiles)
returns json
language sql
stable
set search_path = public
as $$
  select json_build_object(
    'id', prof.id,
    'email', prof.email,
    'full_name', prof.full_name,
    'avatar_url', prof.avatar_url,
    'currency', prof.currency,
    'has_pin', prof.has_pin,
    'pin_enabled', prof.pin_enabled,
    'created_at', prof.created_at,
    'updated_at', prof.updated_at
  );
$$;

create or replace function public.ensure_user_profile()
returns json
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  u_id uuid := auth.uid();
  u_email text;
  u_name text;
  prof public.profiles;
begin
  if u_id is null then
    return json_build_object('success', false, 'error', 'Unauthorized');
  end if;

  select * into prof from public.profiles where id = u_id;

  if not found then
    select email, raw_user_meta_data->>'full_name' into u_email, u_name
    from auth.users where id = u_id;

    insert into public.profiles (id, email, full_name, currency, has_pin, pin_enabled)
    values (
      u_id,
      u_email,
      coalesce(u_name, split_part(coalesce(u_email, 'user'), '@', 1)),
      'BDT',
      false,
      false
    )
    on conflict (id) do nothing;

    select * into prof from public.profiles where id = u_id;
  end if;

  perform public.seed_default_accounts_for_user(u_id);
  perform public.seed_default_categories_for_user(u_id);

  return public.profile_public_json(prof);
end;
$$;

-- ------------------------------------------------------------------------------
-- 2. PIN RPCs with server-side attempt limiting
-- ------------------------------------------------------------------------------
-- 5 free attempts, then 30s, 60s, 120s ... capped at 15 minutes per attempt.
create or replace function public.pin_lock_delay(attempts integer)
returns interval
language sql
immutable
as $$
  select case
    when attempts <= 5 then null
    else least(interval '15 minutes', interval '30 seconds' * power(2, attempts - 6))
  end;
$$;

create or replace function public.set_user_pin(pin_input text)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  user_id uuid := auth.uid();
begin
  if user_id is null then
    return json_build_object('success', false, 'error', 'Unauthorized');
  end if;

  if pin_input is null or pin_input !~ '^[0-9]{5}$' then
    return json_build_object('success', false, 'error', 'PIN must be exactly 5 digits');
  end if;

  insert into public.profiles (id, email, full_name, currency, has_pin, pin_enabled, pin_hash)
  values (
    user_id,
    (select email from auth.users where id = user_id),
    (select coalesce(raw_user_meta_data->>'full_name', split_part(coalesce(email, 'user'), '@', 1))
       from auth.users where id = user_id),
    'BDT',
    true,
    true,
    extensions.crypt(pin_input, extensions.gen_salt('bf', 10))
  )
  on conflict (id) do update
  set
    pin_hash = extensions.crypt(pin_input, extensions.gen_salt('bf', 10)),
    has_pin = true,
    pin_enabled = true,
    pin_failed_attempts = 0,
    pin_locked_until = null,
    updated_at = timezone('utc'::text, now());

  return json_build_object('success', true);
end;
$$;

create or replace function public.verify_user_pin(pin_input text)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  uid uuid := auth.uid();
  stored_hash text;
  failed integer;
  locked_until_at timestamptz;
  next_lock timestamptz;
  is_valid boolean;
begin
  if uid is null then
    return json_build_object('success', false, 'error', 'Unauthorized');
  end if;

  select pin_hash, coalesce(pin_failed_attempts, 0), pin_locked_until
    into stored_hash, failed, locked_until_at
  from public.profiles
  where id = uid and pin_enabled = true
  for update;

  if stored_hash is null then
    return json_build_object('success', false, 'error', 'No active PIN set for this account');
  end if;

  if locked_until_at is not null and locked_until_at > now() then
    return json_build_object(
      'success', false,
      'error', 'Too many wrong attempts. Please wait and try again.',
      'locked_until', locked_until_at
    );
  end if;

  -- coalesce: a NULL pin must count as wrong, never as "unknown".
  is_valid := coalesce(
    pin_input ~ '^[0-9]{5}$' and stored_hash = extensions.crypt(pin_input, stored_hash),
    false
  );

  if is_valid then
    update public.profiles
    set pin_failed_attempts = 0, pin_locked_until = null
    where id = uid;
    return json_build_object('success', true);
  end if;

  failed := failed + 1;
  next_lock := case when public.pin_lock_delay(failed) is null then null
                    else now() + public.pin_lock_delay(failed) end;

  update public.profiles
  set pin_failed_attempts = failed, pin_locked_until = next_lock
  where id = uid;

  return json_build_object(
    'success', false,
    'error', case when next_lock is null then 'Incorrect PIN'
                  else 'Incorrect PIN. Too many attempts, please wait before trying again.' end,
    'attempts', failed,
    'locked_until', next_lock
  );
end;
$$;

create or replace function public.disable_user_pin(current_pin text)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  uid uuid := auth.uid();
  stored_hash text;
  failed integer;
  locked_until_at timestamptz;
  next_lock timestamptz;
  is_valid boolean;
begin
  if uid is null then
    return json_build_object('success', false, 'error', 'Unauthorized');
  end if;

  select pin_hash, coalesce(pin_failed_attempts, 0), pin_locked_until
    into stored_hash, failed, locked_until_at
  from public.profiles
  where id = uid
  for update;

  if stored_hash is null then
    return json_build_object('success', false, 'error', 'No active PIN set for this account');
  end if;

  if locked_until_at is not null and locked_until_at > now() then
    return json_build_object(
      'success', false,
      'error', 'Too many wrong attempts. Please wait and try again.',
      'locked_until', locked_until_at
    );
  end if;

  -- The original `stored_hash != crypt(NULL, ...)` evaluated to NULL, so a
  -- NULL pin skipped the check and removed the PIN. Treat NULL as wrong.
  is_valid := coalesce(
    current_pin ~ '^[0-9]{5}$' and stored_hash = extensions.crypt(current_pin, stored_hash),
    false
  );

  if not is_valid then
    failed := failed + 1;
    next_lock := case when public.pin_lock_delay(failed) is null then null
                      else now() + public.pin_lock_delay(failed) end;
    update public.profiles
    set pin_failed_attempts = failed, pin_locked_until = next_lock
    where id = uid;
    return json_build_object('success', false, 'error', 'Invalid current PIN', 'locked_until', next_lock);
  end if;

  update public.profiles
  set
    pin_hash = null,
    has_pin = false,
    pin_enabled = false,
    pin_failed_attempts = 0,
    pin_locked_until = null,
    updated_at = timezone('utc'::text, now())
  where id = uid;

  return json_build_object('success', true);
end;
$$;

-- ------------------------------------------------------------------------------
-- 3. SEED HELPERS: only for yourself (or internal/service calls)
-- ------------------------------------------------------------------------------
create or replace function public.seed_default_accounts_for_user(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if target_user_id is null then
    return;
  end if;

  -- auth.uid() is null for triggers on auth.users and for the service role.
  if auth.uid() is not null and auth.uid() <> target_user_id then
    return;
  end if;

  if not exists (select 1 from public.accounts where user_id = target_user_id) then
    insert into public.accounts (
      user_id, name, type, opening_balance, current_balance, currency, is_default, color, notes
    )
    values
      (target_user_id, 'Cash in Hand', 'cash', 0.00, 0.00, 'BDT', true,  '#10b981', 'Physical cash wallet'),
      (target_user_id, 'Bank Account', 'bank', 0.00, 0.00, 'BDT', false, '#3b82f6', 'Primary bank account'),
      (target_user_id, 'bKash Wallet', 'mobile_wallet', 0.00, 0.00, 'BDT', false, '#ec4899', 'Mobile financial service');
  end if;
end;
$$;

create or replace function public.seed_default_categories_for_user(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if target_user_id is null then
    return;
  end if;

  if auth.uid() is not null and auth.uid() <> target_user_id then
    return;
  end if;

  insert into public.categories (user_id, name, icon, color, type, monthly_limit, is_default)
  select target_user_id, d.name, d.icon, d.color, d.type, 0.00, true
  from (values
    ('Groceries',              'shopping-cart', '#10b981', 'expense'),
    ('Food & Dining',          'utensils',      '#f59e0b', 'expense'),
    ('Transport',              'car',           '#3b82f6', 'expense'),
    ('Housing & Utilities',    'home',          '#6366f1', 'expense'),
    ('Entertainment',          'film',          '#ec4899', 'expense'),
    ('Health & Wellness',      'heart',         '#ef4444', 'expense'),
    ('Shopping',               'shopping-bag',  '#8b5cf6', 'expense'),
    ('General Expense',        'tag',           '#64748b', 'expense'),
    ('Salary',                 'briefcase',     '#10b981', 'income'),
    ('Freelance / Contract',   'laptop',        '#059669', 'income'),
    ('Investments & Dividends','trending-up',   '#3b82f6', 'income'),
    ('Business & Sales',       'store',         '#6366f1', 'income'),
    ('Gifts & Bonuses',        'gift',          '#ec4899', 'income'),
    ('Rental Income',          'home',          '#8b5cf6', 'income'),
    ('Other Income',           'plus-circle',   '#14b8a6', 'income')
  ) as d(name, icon, color, type)
  where not exists (
    select 1 from public.categories c
    where c.user_id = target_user_id
      and lower(c.name) = lower(d.name)
      and c.type = d.type
  );
end;
$$;

-- The app never calls these directly; ensure_user_profile() and the profile
-- trigger run them as the function owner.
revoke execute on function public.seed_default_accounts_for_user(uuid) from public, anon, authenticated;
revoke execute on function public.seed_default_categories_for_user(uuid) from public, anon, authenticated;
grant execute on function public.seed_default_accounts_for_user(uuid) to service_role;
grant execute on function public.seed_default_categories_for_user(uuid) to service_role;

-- ------------------------------------------------------------------------------
-- 4. CROSS-TENANT REFERENCES: a row may only point at the owner's own data
-- ------------------------------------------------------------------------------
create or replace function public.trg_validate_expense_references()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.account_id is not null and not exists (
    select 1 from public.accounts a where a.id = new.account_id and a.user_id = new.user_id
  ) then
    raise exception 'Account not found or access denied' using errcode = '42501';
  end if;

  if new.to_account_id is not null and not exists (
    select 1 from public.accounts a where a.id = new.to_account_id and a.user_id = new.user_id
  ) then
    raise exception 'Destination account not found or access denied' using errcode = '42501';
  end if;

  if new.category_id is not null and not exists (
    select 1 from public.categories c
    where c.id = new.category_id and (c.user_id = new.user_id or c.user_id is null)
  ) then
    raise exception 'Category not found or access denied' using errcode = '42501';
  end if;

  if new.contact_id is not null and not exists (
    select 1 from public.contacts ct where ct.id = new.contact_id and ct.user_id = new.user_id
  ) then
    raise exception 'Contact not found or access denied' using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_expense_references on public.expenses;
create trigger trg_validate_expense_references
  before insert or update of user_id, account_id, to_account_id, category_id, contact_id
  on public.expenses
  for each row execute function public.trg_validate_expense_references();

create or replace function public.trg_validate_budget_references()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.category_id is not null and not exists (
    select 1 from public.categories c
    where c.id = new.category_id and (c.user_id = new.user_id or c.user_id is null)
  ) then
    raise exception 'Category not found or access denied' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_validate_budget_references on public.budgets;
create trigger trg_validate_budget_references
  before insert or update of user_id, category_id
  on public.budgets
  for each row execute function public.trg_validate_budget_references();

-- ------------------------------------------------------------------------------
-- 5. BALANCE TRIGGER: also recalculate when a row leaves an account
-- ------------------------------------------------------------------------------
create or replace function public.trg_sync_account_balance()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if (TG_OP = 'DELETE') then
    if old.account_id is not null then
      perform public.recalculate_account_balance(old.account_id);
    end if;
    return old;
  elsif (TG_OP = 'UPDATE') then
    if old.account_id is not null and old.account_id is distinct from new.account_id then
      perform public.recalculate_account_balance(old.account_id);
    end if;
    if new.account_id is not null then
      perform public.recalculate_account_balance(new.account_id);
    end if;
    return new;
  elsif (TG_OP = 'INSERT') then
    if new.account_id is not null then
      perform public.recalculate_account_balance(new.account_id);
    end if;
    return new;
  end if;
  return null;
end;
$$;

-- ------------------------------------------------------------------------------
-- 6. FUNCTION GRANTS (recreate the allow-list; helpers stay private)
-- ------------------------------------------------------------------------------
revoke execute on function public.profile_public_json(public.profiles) from public, anon, authenticated;
revoke execute on function public.pin_lock_delay(integer) from public, anon, authenticated;
revoke execute on function public.trg_validate_expense_references() from public, anon, authenticated;
revoke execute on function public.trg_validate_budget_references() from public, anon, authenticated;
revoke execute on function public.trg_sync_account_balance() from public, anon, authenticated;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.ensure_user_profile()',
    'public.set_user_pin(text)',
    'public.verify_user_pin(text)',
    'public.disable_user_pin(text)',
    'public.transfer_between_accounts(uuid,uuid,numeric,text,date)',
    'public.adjust_account_balance(uuid,numeric,text,text,text,date)',
    'public.recalculate_account_balance(uuid)',
    'public.get_accounting_summary(date,date)',
    'public.get_category_monthly_usage(integer,integer)',
    'public.reset_user_transactions()',
    'public.record_debt_transaction(uuid,uuid,numeric,text,text,text,date,date)'
  ] loop
    if to_regprocedure(fn) is not null then
      execute format('revoke execute on function %s from public, anon', fn);
      execute format('grant execute on function %s to authenticated, service_role', fn);
    end if;
  end loop;

  if to_regprocedure('public.reset_all_transactions()') is not null then
    execute 'revoke execute on function public.reset_all_transactions() from public, anon, authenticated';
    execute 'grant execute on function public.reset_all_transactions() to service_role';
  end if;
end $$;

-- Recalculate every balance once so rows affected by bug 5 are corrected.
do $$
declare
  a record;
begin
  for a in select id from public.accounts loop
    perform public.recalculate_account_balance(a.id);
  end loop;
end $$;

commit;

-- ==============================================================================
-- DONE. Verify as a signed-in user:
--   select pin_hash from profiles;          -- permission denied
--   select id, has_pin from profiles;       -- works
-- ==============================================================================
