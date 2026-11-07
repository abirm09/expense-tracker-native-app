-- ==============================================================================
-- FIX MULTI-USER QUERIES & SIGNUP - EXPENSE TRACKER
-- ==============================================================================
-- Run this ONCE in the Supabase SQL Editor if the app shows empty accounts,
-- categories, transactions, budgets or contacts after the multi-user migration,
-- or if signing up fails with:
--
--   Database error saving new user
--
-- Root causes this repairs:
--   1. `accounts` was created by the old single-user migration, so subsequent
--      `create table if not exists` statements never added `currency`,
--      `institution_name`, `icon` and `is_archived`. The default-account seed
--      trigger therefore aborted every signup.
--   2. Existing users never received their own categories/accounts.
--   3. Transactions/budgets still pointed at the old shared global categories.
--   4. Anonymous (unauthenticated) visitors still had broad grants.
--
-- Safe to run multiple times: every statement is idempotent.
-- ==============================================================================

begin;

-- ------------------------------------------------------------------------------
-- 1. REPAIR TABLE SHAPES
-- ------------------------------------------------------------------------------

-- Profiles (older tables can miss the PIN/currency columns)
alter table public.profiles add column if not exists email text;
alter table public.profiles add column if not exists full_name text;
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists currency text not null default 'BDT';
alter table public.profiles alter column currency set default 'BDT';
alter table public.profiles add column if not exists has_pin boolean not null default false;
alter table public.profiles add column if not exists pin_hash text;
alter table public.profiles add column if not exists pin_enabled boolean not null default false;
alter table public.profiles add column if not exists created_at timestamptz not null default timezone('utc'::text, now());
alter table public.profiles add column if not exists updated_at timestamptz not null default timezone('utc'::text, now());

-- Categories
alter table public.categories add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.categories add column if not exists name text;
alter table public.categories add column if not exists icon text default 'tag';
alter table public.categories add column if not exists color text default '#10b981';
alter table public.categories add column if not exists type text default 'expense';
alter table public.categories add column if not exists monthly_limit numeric(12, 2) default 0.00;
alter table public.categories add column if not exists is_default boolean default false;
alter table public.categories add column if not exists created_at timestamptz not null default timezone('utc'::text, now());

alter table public.categories drop constraint if exists categories_type_check;
alter table public.categories add constraint categories_type_check
  check (type is null or type in ('expense', 'income', 'both'));

-- Accounts: the four columns added after the original 05 migration.
alter table public.accounts add column if not exists currency text not null default 'BDT';
alter table public.accounts alter column currency set default 'BDT';
alter table public.accounts add column if not exists institution_name text;
alter table public.accounts add column if not exists icon text default 'wallet';
alter table public.accounts add column if not exists is_archived boolean not null default false;
alter table public.accounts add column if not exists account_number text;
alter table public.accounts add column if not exists color text default '#10b981';
alter table public.accounts add column if not exists is_default boolean not null default false;
alter table public.accounts add column if not exists notes text;
alter table public.accounts add column if not exists created_at timestamptz not null default now();
alter table public.accounts add column if not exists updated_at timestamptz not null default now();

-- Accept every value ever written by the app and by older migrations.
alter table public.accounts drop constraint if exists accounts_type_check;
alter table public.accounts add constraint accounts_type_check check (
  type in (
    'cash',
    'bank',
    'mobile_wallet',
    'other',
    'mobile_banking',
    'credit_card',
    'savings',
    'investment'
  )
);

-- Contacts must exist before `expenses.contact_id` can reference it.
create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text,
  phone text not null,
  email text,
  whatsapp text,
  notes text,
  avatar_url text,
  created_at timestamptz not null default timezone('utc'::text, now()),
  updated_at timestamptz not null default timezone('utc'::text, now())
);

alter table public.contacts add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.contacts add column if not exists name text;
alter table public.contacts add column if not exists phone text;
alter table public.contacts add column if not exists email text;
alter table public.contacts add column if not exists whatsapp text;
alter table public.contacts add column if not exists notes text;
alter table public.contacts add column if not exists avatar_url text;
alter table public.contacts add column if not exists created_at timestamptz not null default timezone('utc'::text, now());
alter table public.contacts add column if not exists updated_at timestamptz not null default timezone('utc'::text, now());

-- Expenses / transactions
alter table public.expenses add column if not exists account_id uuid references public.accounts(id) on delete set null;
alter table public.expenses add column if not exists to_account_id uuid references public.accounts(id) on delete set null;
alter table public.expenses add column if not exists transfer_group_id uuid;
alter table public.expenses add column if not exists entry_type text;
alter table public.expenses add column if not exists currency text default 'BDT';
alter table public.expenses add column if not exists contact_id uuid references public.contacts(id) on delete cascade;
alter table public.expenses add column if not exists debt_type text;
alter table public.expenses add column if not exists due_date date;

alter table public.expenses drop constraint if exists expenses_type_check;
alter table public.expenses add constraint expenses_type_check
  check (type is null or type in ('expense', 'income', 'transfer'));

alter table public.expenses drop constraint if exists expenses_entry_type_check;
alter table public.expenses add constraint expenses_entry_type_check check (
  entry_type is null or entry_type in ('debit', 'credit', 'transfer_out', 'transfer_in', 'adjustment')
);

alter table public.expenses drop constraint if exists expenses_debt_type_check;
alter table public.expenses add constraint expenses_debt_type_check check (
  debt_type is null or debt_type in ('receivable', 'payable', 'receivable_payment', 'payable_payment')
);

-- Budgets
alter table public.budgets add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.budgets add column if not exists category_id uuid references public.categories(id) on delete cascade;
alter table public.budgets add column if not exists amount numeric(12, 2);
alter table public.budgets add column if not exists month integer;
alter table public.budgets add column if not exists year integer;
alter table public.budgets add column if not exists created_at timestamptz not null default timezone('utc'::text, now());

-- The app upserts with onConflict(user_id, category_id, month, year), which
-- needs a unique index/constraint on exactly those columns.
create unique index if not exists budgets_user_id_category_id_month_year_key
  on public.budgets (user_id, category_id, month, year);

-- ------------------------------------------------------------------------------
-- 2. HELPER FUNCTIONS (per-user defaults)
-- ------------------------------------------------------------------------------

-- Default accounts for one user.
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

  if not exists (select 1 from public.accounts where user_id = target_user_id) then
    insert into public.accounts (
      user_id,
      name,
      type,
      opening_balance,
      current_balance,
      currency,
      is_default,
      color,
      notes
    )
    values
      (target_user_id, 'Cash in Hand', 'cash', 0.00, 0.00, 'BDT', true,  '#10b981', 'Physical cash wallet'),
      (target_user_id, 'Bank Account', 'bank', 0.00, 0.00, 'BDT', false, '#3b82f6', 'Primary bank account'),
      (target_user_id, 'bKash Wallet', 'mobile_wallet', 0.00, 0.00, 'BDT', false, '#ec4899', 'Mobile financial service');
  end if;
end;
$$;

-- Default categories for one user.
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

  insert into public.categories (user_id, name, icon, color, type, monthly_limit, is_default)
  select
    target_user_id,
    d.name,
    d.icon,
    d.color,
    d.type,
    0.00,
    true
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
    select 1
    from public.categories c
    where c.user_id = target_user_id
      and lower(c.name) = lower(d.name)
      and c.type = d.type
  );
end;
$$;

-- Seed both default sets whenever a profile row is created.
create or replace function public.trg_seed_user_defaults_on_profile_create()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  perform public.seed_default_accounts_for_user(new.id);
  perform public.seed_default_categories_for_user(new.id);
  return new;
end;
$$;

drop trigger if exists trg_profile_seed_accounts on public.profiles;
drop trigger if exists trg_profile_seed_user_defaults on public.profiles;
create trigger trg_profile_seed_user_defaults
  after insert on public.profiles
  for each row execute function public.trg_seed_user_defaults_on_profile_create();

-- Profile row for new auth users (the profile trigger above seeds defaults).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url, currency)
  values (
    new.id,
    new.email,
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'avatar_url',
    'BDT'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- RPC used by the app on sign-in; also repairs older profiles.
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
  prof record;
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
    returning * into prof;
  end if;

  perform public.seed_default_accounts_for_user(u_id);
  perform public.seed_default_categories_for_user(u_id);

  return row_to_json(prof);
end;
$$;

-- ------------------------------------------------------------------------------
-- 3. BACKFILL EVERY EXISTING USER
-- ------------------------------------------------------------------------------

insert into public.profiles (id, email, full_name, currency, has_pin, pin_enabled)
select
  u.id,
  u.email,
  coalesce(
    u.raw_user_meta_data->>'full_name',
    split_part(coalesce(u.email, 'user'), '@', 1)
  ),
  'BDT',
  false,
  false
from auth.users u
on conflict (id) do nothing;

do $$
declare
  u record;
begin
  for u in select id from auth.users loop
    perform public.seed_default_accounts_for_user(u.id);
    perform public.seed_default_categories_for_user(u.id);
  end loop;
end $$;

-- Re-point transactions from shared/global categories to the user's own copy.
-- Only rows with a real match are changed; everything else keeps its old value.
with mapping as (
  select distinct on (cg.id, cu.user_id)
    cg.id as old_id,
    cu.user_id,
    cu.id as new_id
  from public.categories cg
  join public.categories cu
    on cu.user_id is not null
   and lower(cu.name) = lower(cg.name)
   and cu.type = cg.type
  where cg.user_id is null
  order by cg.id, cu.user_id, cu.id
)
update public.expenses e
set category_id = m.new_id
from mapping m
where e.category_id = m.old_id
  and e.user_id = m.user_id;

-- Re-point budgets the same way.
with mapping as (
  select distinct on (cg.id, cu.user_id)
    cg.id as old_id,
    cu.user_id,
    cu.id as new_id
  from public.categories cg
  join public.categories cu
    on cu.user_id is not null
   and lower(cu.name) = lower(cg.name)
   and cu.type = cg.type
  where cg.user_id is null
  order by cg.id, cu.user_id, cu.id
)
update public.budgets b
set category_id = m.new_id
from mapping m
where b.category_id = m.old_id
  and b.user_id = m.user_id;

-- Remove the old shared defaults once nothing references them.
delete from public.categories c
where c.user_id is null
  and c.is_default = true
  and not exists (select 1 from public.expenses e where e.category_id = c.id)
  and not exists (select 1 from public.budgets b where b.category_id = c.id);

-- ------------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY
-- ------------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.accounts enable row level security;
alter table public.expenses enable row level security;
alter table public.budgets enable row level security;
alter table public.contacts enable row level security;

drop policy if exists "Users can view their own profile" on public.profiles;
create policy "Users can view their own profile"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "Users can insert their own profile" on public.profiles;
create policy "Users can insert their own profile"
  on public.profiles for insert
  with check (auth.uid() = id);

-- Categories: own rows plus any legacy global fallback.
drop policy if exists "Users can manage their own categories" on public.categories;
drop policy if exists "Users can view default categories and their own" on public.categories;
create policy "Users can view default categories and their own"
  on public.categories for select
  using (user_id is null or auth.uid() = user_id);

drop policy if exists "Users can insert their own categories" on public.categories;
create policy "Users can insert their own categories"
  on public.categories for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own categories" on public.categories;
create policy "Users can update their own categories"
  on public.categories for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own categories" on public.categories;
create policy "Users can delete their own categories"
  on public.categories for delete
  using (auth.uid() = user_id);

-- Accounts
drop policy if exists "Users can manage their own accounts" on public.accounts;
drop policy if exists "Users can view own accounts" on public.accounts;
create policy "Users can view own accounts"
  on public.accounts for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own accounts" on public.accounts;
create policy "Users can insert own accounts"
  on public.accounts for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own accounts" on public.accounts;
create policy "Users can update own accounts"
  on public.accounts for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own accounts" on public.accounts;
create policy "Users can delete own accounts"
  on public.accounts for delete
  using (auth.uid() = user_id);

-- Expenses / transactions
drop policy if exists "Users can manage their own expenses" on public.expenses;
create policy "Users can manage their own expenses"
  on public.expenses for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Budgets
drop policy if exists "Users can manage their own budgets" on public.budgets;
create policy "Users can manage their own budgets"
  on public.budgets for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Contacts
drop policy if exists "Users can view own contacts" on public.contacts;
create policy "Users can view own contacts"
  on public.contacts for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own contacts" on public.contacts;
create policy "Users can insert own contacts"
  on public.contacts for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own contacts" on public.contacts;
create policy "Users can update own contacts"
  on public.contacts for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own contacts" on public.contacts;
create policy "Users can delete own contacts"
  on public.contacts for delete
  using (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 5. INDEXES
-- ------------------------------------------------------------------------------
create index if not exists idx_categories_user_id on public.categories(user_id);
create index if not exists idx_categories_user_type on public.categories(user_id, type);
create index if not exists idx_accounts_user_id on public.accounts(user_id);
create index if not exists idx_expenses_user_id on public.expenses(user_id);
create index if not exists idx_expenses_user_date on public.expenses(user_id, date desc);
create index if not exists idx_expenses_user_category on public.expenses(user_id, category_id);
create index if not exists idx_expenses_contact_id on public.expenses(contact_id);
create index if not exists idx_expenses_debt_type on public.expenses(debt_type);
create index if not exists idx_budgets_user_id on public.budgets(user_id);
create index if not exists idx_budgets_user_period on public.budgets(user_id, year, month);
create index if not exists idx_contacts_user_id on public.contacts(user_id);
create index if not exists idx_contacts_phone on public.contacts(phone);

-- ------------------------------------------------------------------------------
-- 6. GRANTS & ANONYMOUS LOCKDOWN
-- ------------------------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;

-- Personal data is for signed-in users only.
revoke all on table public.profiles   from anon;
revoke all on table public.categories from anon;
revoke all on table public.accounts   from anon;
revoke all on table public.expenses   from anon;
revoke all on table public.budgets    from anon;
revoke all on table public.contacts   from anon;

grant all privileges on table public.profiles   to authenticated, service_role;
grant all privileges on table public.categories to authenticated, service_role;
grant all privileges on table public.accounts   to authenticated, service_role;
grant all privileges on table public.expenses   to authenticated, service_role;
grant all privileges on table public.budgets    to authenticated, service_role;
grant all privileges on table public.contacts   to authenticated, service_role;

grant all on all sequences in schema public to authenticated, service_role;

-- Functions default to EXECUTE for PUBLIC, which includes `anon`. Revoke the
-- default from both roles, then grant only what signed-in users need. Grants are
-- conditional because an old database may not have every routine yet.
revoke execute on all functions in schema public from public;
revoke execute on all functions in schema public from anon;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.ensure_user_profile()',
    'public.set_user_pin(text)',
    'public.verify_user_pin(text)',
    'public.disable_user_pin(text)',
    'public.seed_default_accounts_for_user(uuid)',
    'public.seed_default_categories_for_user(uuid)',
    'public.transfer_between_accounts(uuid,uuid,numeric,text,date)',
    'public.adjust_account_balance(uuid,numeric,text,text,text,date)',
    'public.recalculate_account_balance(uuid)',
    'public.get_accounting_summary(date,date)',
    'public.get_category_monthly_usage(integer,integer)',
    'public.reset_user_transactions()',
    'public.record_debt_transaction(uuid,uuid,numeric,text,text,text,date,date)'
  ] loop
    if to_regprocedure(fn) is not null then
      execute format('grant execute on function %s to authenticated, service_role', fn);
    end if;
  end loop;

  -- Destructive: wipes every user's ledger. Service role only.
  if to_regprocedure('public.reset_all_transactions()') is not null then
    execute 'revoke execute on function public.reset_all_transactions() from public, anon, authenticated';
    execute 'grant execute on function public.reset_all_transactions() to service_role';
  end if;
end $$;

-- ------------------------------------------------------------------------------
-- 7. RECALCULATE EXISTING BALANCES
-- ------------------------------------------------------------------------------
-- Fixes balances that were left stale while the seed trigger was failing.
do $$
declare
  a record;
begin
  if to_regprocedure('public.recalculate_account_balance(uuid)') is null then
    return;
  end if;

  for a in select id from public.accounts loop
    perform public.recalculate_account_balance(a.id);
  end loop;
end $$;

commit;

-- ==============================================================================
-- DONE. Sign up again (or sign in) and the app will have its own profile,
-- accounts and categories. Existing rows are re-linked to the user's own
-- categories and every query is scoped to auth.uid().
-- ==============================================================================
