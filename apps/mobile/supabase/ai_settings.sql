-- ==============================================================================
-- AI SETTINGS (idempotent)
-- ==============================================================================
-- Run in the Supabase SQL Editor AFTER security_hardening.sql. Safe to re-run.
--
-- What it adds:
--   * app_admins          who may manage AI settings (the app owner)
--   * ai_credentials      one API key per provider, stored encrypted in Supabase
--                         Vault; only the last four characters are kept in clear
--   * ai_models           the catalog of models the app may call, with prices
--                         (USD per one million tokens) and default flags
--   * ai_usage_events     token usage and cost per call, for limits and billing
--   * ai_settings_audit   who changed which setting (never the key itself)
--   * admin RPCs          read and change the settings from the app
--   * service RPCs        let Edge Functions read the default model and its key
--
-- Clients never read keys: the tables have no client privileges, admin RPCs
-- only return `configured` + `last4`, and decrypted keys are only reachable by
-- the service_role used inside Edge Functions.
--
-- After running, make yourself the admin (replace the email):
--   insert into public.app_admins (user_id)
--   select id from auth.users where email = 'you@example.com'
--   on conflict do nothing;
-- ==============================================================================

begin;

-- Supabase Vault is installed on every Supabase project; make sure it is on.
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'supabase_vault')
     and exists (select 1 from pg_available_extensions where name = 'supabase_vault') then
    create extension supabase_vault;
  end if;
end $$;

-- ------------------------------------------------------------------------------
-- 1. ADMINS
-- ------------------------------------------------------------------------------
create table if not exists public.app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default timezone('utc'::text, now())
);

alter table public.app_admins enable row level security;
revoke all on table public.app_admins from anon, authenticated;
grant all privileges on table public.app_admins to service_role;

create or replace function public.is_app_admin()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (select 1 from public.app_admins where user_id = auth.uid());
$$;

create or replace function public.ai_require_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null or not exists (select 1 from public.app_admins where user_id = uid) then
    raise exception 'Only the app owner can manage AI settings' using errcode = '42501';
  end if;
  return uid;
end;
$$;

-- ------------------------------------------------------------------------------
-- 2. TABLES
-- ------------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'ai_provider' and typnamespace = 'public'::regnamespace) then
    create type public.ai_provider as enum ('ANTHROPIC', 'OPENAI', 'GEMINI');
  end if;
end $$;

create table if not exists public.ai_credentials (
  id uuid primary key default gen_random_uuid(),
  provider public.ai_provider not null unique,
  -- Supabase Vault secret holding the API key (vault.secrets.id).
  vault_secret_id uuid,
  api_key_last4 text,
  enabled boolean not null default true,
  last_tested_at timestamptz,
  last_test_ok boolean,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default timezone('utc'::text, now()),
  updated_at timestamptz not null default timezone('utc'::text, now())
);

create table if not exists public.ai_models (
  id uuid primary key default gen_random_uuid(),
  provider public.ai_provider not null,
  model_id text not null,
  display_name text not null,
  is_custom boolean not null default false,
  enabled boolean not null default true,
  is_default boolean not null default false,
  is_provider_default boolean not null default false,
  currency char(3) not null default 'USD',
  input_price_per_mtok numeric(12, 4) not null,
  output_price_per_mtok numeric(12, 4) not null,
  cached_input_price_per_mtok numeric(12, 4),
  context_window integer,
  notes text,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default timezone('utc'::text, now()),
  updated_at timestamptz not null default timezone('utc'::text, now()),
  constraint ai_models_provider_model_key unique (provider, model_id),
  constraint ai_model_price_non_negative check (
    input_price_per_mtok >= 0
    and output_price_per_mtok >= 0
    and (cached_input_price_per_mtok is null or cached_input_price_per_mtok >= 0)
  ),
  constraint ai_model_id_format check (model_id ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$'),
  constraint ai_model_display_name_length check (char_length(btrim(display_name)) between 1 and 80),
  constraint ai_model_context_window_range check (context_window is null or context_window between 1 and 100000000),
  constraint ai_model_notes_length check (notes is null or char_length(notes) <= 500),
  -- A default must be callable.
  constraint ai_model_default_enabled check (enabled or (not is_default and not is_provider_default))
);

create unique index if not exists ai_model_one_default
  on public.ai_models (is_default) where is_default;
create unique index if not exists ai_model_one_provider_default
  on public.ai_models (provider) where is_provider_default;

create table if not exists public.ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider public.ai_provider not null,
  model_id text not null,
  feature text not null,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cost_usd numeric(14, 6) not null default 0 check (cost_usd >= 0),
  ok boolean not null default true,
  created_at timestamptz not null default timezone('utc'::text, now())
);

create index if not exists ai_usage_events_user_created_idx
  on public.ai_usage_events (user_id, created_at desc);

create table if not exists public.ai_settings_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id uuid,
  changes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc'::text, now())
);

alter table public.ai_credentials enable row level security;
alter table public.ai_models enable row level security;
alter table public.ai_usage_events enable row level security;
alter table public.ai_settings_audit enable row level security;

revoke all on table public.ai_credentials from anon, authenticated;
revoke all on table public.ai_models from anon, authenticated;
revoke all on table public.ai_usage_events from anon, authenticated;
revoke all on table public.ai_settings_audit from anon, authenticated;
grant all privileges on table public.ai_credentials, public.ai_models,
  public.ai_usage_events, public.ai_settings_audit to service_role;

-- Users may see their own AI usage; rows are only written by Edge Functions.
grant select on table public.ai_usage_events to authenticated;
drop policy if exists "Users can view their own AI usage" on public.ai_usage_events;
create policy "Users can view their own AI usage"
  on public.ai_usage_events for select
  to authenticated
  using (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 3. INTERNAL HELPERS
-- ------------------------------------------------------------------------------
create or replace function public.ai_key_secret_name(p_provider public.ai_provider)
returns text
language sql
immutable
as $$
  select 'ai_credentials:' || lower(p_provider::text) || ':api_key';
$$;

create or replace function public.ai_audit(
  p_actor uuid, p_action text, p_target_type text, p_target_id uuid, p_changes jsonb
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.ai_settings_audit (actor_id, action, target_type, target_id, changes)
  values (p_actor, p_action, p_target_type, p_target_id, coalesce(p_changes, '{}'::jsonb));
$$;

create or replace function public.ai_model_json(m public.ai_models)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'id', m.id,
    'provider', m.provider,
    'model_id', m.model_id,
    'display_name', m.display_name,
    'is_custom', m.is_custom,
    'enabled', m.enabled,
    'is_default', m.is_default,
    'is_provider_default', m.is_provider_default,
    'currency', m.currency,
    -- Decimal strings, never floats: "2.5000" -> "2.5".
    'input_price_per_mtok', trim_scale(m.input_price_per_mtok)::text,
    'output_price_per_mtok', trim_scale(m.output_price_per_mtok)::text,
    'cached_input_price_per_mtok', case when m.cached_input_price_per_mtok is null then null
                                        else trim_scale(m.cached_input_price_per_mtok)::text end,
    'context_window', m.context_window,
    'notes', m.notes,
    'updated_at', m.updated_at
  );
$$;

-- ------------------------------------------------------------------------------
-- 4. ADMIN RPCs (called from the app)
-- ------------------------------------------------------------------------------
create or replace function public.ai_admin_get_settings()
returns jsonb
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  providers jsonb;
  models jsonb;
  default_ready boolean;
begin
  perform public.ai_require_admin();

  select coalesce(jsonb_agg(jsonb_build_object(
      'provider', p.provider,
      'configured', c.vault_secret_id is not null,
      'last4', c.api_key_last4,
      'enabled', coalesce(c.enabled, true),
      -- False when the Vault secret was removed or cannot be decrypted.
      'readable', c.vault_secret_id is null or ds.decrypted_secret is not null,
      'usable', c.vault_secret_id is not null and ds.decrypted_secret is not null and coalesce(c.enabled, true),
      'last_tested_at', c.last_tested_at,
      'last_test_ok', c.last_test_ok
    ) order by p.ord), '[]'::jsonb)
  into providers
  from unnest(enum_range(null::public.ai_provider)) with ordinality as p(provider, ord)
  left join public.ai_credentials c on c.provider = p.provider
  left join vault.decrypted_secrets ds on ds.id = c.vault_secret_id;

  select coalesce(jsonb_agg(public.ai_model_json(m) order by m.provider, m.created_at, m.id), '[]'::jsonb)
  into models
  from public.ai_models m;

  select exists (
    select 1
    from public.ai_models m
    join public.ai_credentials c on c.provider = m.provider
    join vault.decrypted_secrets ds on ds.id = c.vault_secret_id
    where m.is_default and m.enabled and c.enabled and ds.decrypted_secret is not null
  ) into default_ready;

  return jsonb_build_object(
    'providers', providers,
    'models', models,
    'summary', jsonb_build_object(
      'providers_connected', (select count(*) from jsonb_array_elements(providers) e where (e->>'usable')::boolean),
      'models_enabled', (select count(*) from public.ai_models where enabled),
      'models_total', (select count(*) from public.ai_models),
      'default_ready', default_ready
    )
  );
end;
$$;

-- A key left null is kept. Keys can be replaced or cleared but never read back.
create or replace function public.ai_admin_update_provider(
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
  actor uuid := public.ai_require_admin();
  api_key text := nullif(btrim(coalesce(p_api_key, '')), '');
  cred public.ai_credentials;
  secret_id uuid;
  key_pattern text;
  key_message text;
begin
  if api_key is null and not coalesce(p_clear_api_key, false) and p_enabled is null then
    raise exception 'Provide at least one field to update' using errcode = '22023';
  end if;
  if api_key is not null and coalesce(p_clear_api_key, false) then
    raise exception 'Cannot set and clear the key together' using errcode = '22023';
  end if;

  if api_key is not null then
    if char_length(api_key) < 20 or char_length(api_key) > 512 then
      raise exception 'The API key looks too short or too long' using errcode = '22023';
    end if;
    -- Loose shape checks catch a key pasted into the wrong provider; the
    -- connection test is what proves it works.
    case p_provider
      when 'ANTHROPIC' then key_pattern := '^sk-ant-[A-Za-z0-9_-]{20,}$'; key_message := 'Enter an Anthropic API key (sk-ant-…)';
      when 'OPENAI'    then key_pattern := '^sk-[A-Za-z0-9_-]{20,}$';     key_message := 'Enter an OpenAI API key (sk-…)';
      else                  key_pattern := '^[A-Za-z0-9._-]{20,}$';       key_message := 'Enter a Google Gemini API key';
    end case;
    if api_key !~ key_pattern then
      raise exception '%', key_message using errcode = '22023';
    end if;
  end if;

  insert into public.ai_credentials (provider, updated_by)
  values (p_provider, actor)
  on conflict (provider) do nothing;

  select * into cred from public.ai_credentials where provider = p_provider for update;
  secret_id := cred.vault_secret_id;

  if api_key is not null then
    if secret_id is not null and exists (select 1 from vault.secrets where id = secret_id) then
      perform vault.update_secret(secret_id, api_key);
    else
      delete from vault.secrets where name = public.ai_key_secret_name(p_provider);
      secret_id := vault.create_secret(
        api_key,
        public.ai_key_secret_name(p_provider),
        'API key for the ' || p_provider::text || ' AI provider (managed by ai_admin_update_provider)'
      );
    end if;
  elsif coalesce(p_clear_api_key, false) and secret_id is not null then
    delete from vault.secrets where id = secret_id;
    secret_id := null;
  end if;

  update public.ai_credentials
  set
    vault_secret_id = secret_id,
    api_key_last4 = case
      when api_key is not null then right(api_key, 4)
      when coalesce(p_clear_api_key, false) then null
      else api_key_last4 end,
    -- A new or removed key has not been checked yet.
    last_tested_at = case when api_key is not null or coalesce(p_clear_api_key, false) then null else last_tested_at end,
    last_test_ok = case when api_key is not null or coalesce(p_clear_api_key, false) then null else last_test_ok end,
    enabled = coalesce(p_enabled, enabled),
    updated_by = actor,
    updated_at = timezone('utc'::text, now())
  where id = cred.id;

  -- The key itself never reaches the audit log: only which parts changed.
  perform public.ai_audit(actor, 'ai_settings.provider_update', 'ai_credential', cred.id,
    jsonb_build_object(
      'provider', p_provider,
      'credential_replaced', api_key is not null,
      'credential_cleared', coalesce(p_clear_api_key, false),
      'enabled', p_enabled
    ));

  return public.ai_admin_get_settings();
end;
$$;

create or replace function public.ai_admin_create_model(
  p_provider public.ai_provider,
  p_model_id text,
  p_display_name text,
  p_input_price numeric,
  p_output_price numeric,
  p_cached_input_price numeric default null,
  p_context_window integer default null,
  p_notes text default null,
  p_enabled boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  actor uuid := public.ai_require_admin();
  has_provider_default boolean;
  rec public.ai_models;
begin
  if exists (select 1 from public.ai_models where provider = p_provider and model_id = btrim(p_model_id)) then
    raise exception 'This provider already has a model with that ID' using errcode = '23505';
  end if;

  select exists (select 1 from public.ai_models where provider = p_provider and is_provider_default)
  into has_provider_default;

  insert into public.ai_models (
    provider, model_id, display_name, is_custom, enabled, is_provider_default,
    input_price_per_mtok, output_price_per_mtok, cached_input_price_per_mtok,
    context_window, notes, updated_by
  )
  values (
    p_provider, btrim(p_model_id), btrim(p_display_name), true, coalesce(p_enabled, true),
    -- The first model of a provider becomes that provider's default.
    not has_provider_default and coalesce(p_enabled, true),
    p_input_price, p_output_price, p_cached_input_price,
    p_context_window, nullif(btrim(coalesce(p_notes, '')), ''), actor
  )
  returning * into rec;

  perform public.ai_audit(actor, 'ai_settings.model_create', 'ai_model', rec.id,
    jsonb_build_object(
      'provider', p_provider,
      'model_id', rec.model_id,
      'input_price_per_mtok', trim_scale(rec.input_price_per_mtok)::text,
      'output_price_per_mtok', trim_scale(rec.output_price_per_mtok)::text
    ));

  return public.ai_model_json(rec);
end;
$$;

-- Partial update: only keys present in p_changes are applied, so a key with a
-- JSON null clears an optional field. Provider and model ID cannot change.
create or replace function public.ai_admin_update_model(p_id uuid, p_changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  actor uuid := public.ai_require_admin();
  existing public.ai_models;
  rec public.ai_models;
  allowed text[] := array['display_name', 'input_price_per_mtok', 'output_price_per_mtok',
                          'cached_input_price_per_mtok', 'context_window', 'notes', 'enabled'];
  unknown_key text;
  diff jsonb := '{}'::jsonb;
  k text;
begin
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then
    raise exception 'Provide at least one field to update' using errcode = '22023';
  end if;

  select key into unknown_key from jsonb_object_keys(p_changes) as key
  where key <> all (allowed) limit 1;
  if unknown_key is not null then
    raise exception 'Field "%" cannot be changed', unknown_key using errcode = '22023';
  end if;

  select * into existing from public.ai_models where id = p_id for update;
  if not found then
    raise exception 'Model not found' using errcode = 'P0002';
  end if;

  if p_changes ? 'enabled' and jsonb_typeof(p_changes->'enabled') <> 'boolean' then
    raise exception 'enabled must be true or false' using errcode = '22023';
  end if;

  if p_changes ? 'enabled' and not (p_changes->>'enabled')::boolean
     and (existing.is_default or existing.is_provider_default) then
    raise exception 'Choose another default model before turning this one off' using errcode = '23514';
  end if;

  update public.ai_models set
    display_name = case when p_changes ? 'display_name' then btrim(p_changes->>'display_name') else display_name end,
    input_price_per_mtok = case when p_changes ? 'input_price_per_mtok' then (p_changes->>'input_price_per_mtok')::numeric else input_price_per_mtok end,
    output_price_per_mtok = case when p_changes ? 'output_price_per_mtok' then (p_changes->>'output_price_per_mtok')::numeric else output_price_per_mtok end,
    cached_input_price_per_mtok = case when p_changes ? 'cached_input_price_per_mtok' then (p_changes->>'cached_input_price_per_mtok')::numeric else cached_input_price_per_mtok end,
    context_window = case when p_changes ? 'context_window' then (p_changes->>'context_window')::integer else context_window end,
    notes = case when p_changes ? 'notes' then nullif(btrim(coalesce(p_changes->>'notes', '')), '') else notes end,
    enabled = case when p_changes ? 'enabled' then (p_changes->>'enabled')::boolean else enabled end,
    updated_by = actor,
    updated_at = timezone('utc'::text, now())
  where id = p_id
  returning * into rec;

  for k in select jsonb_object_keys(p_changes) loop
    diff := diff || jsonb_build_object(k, jsonb_build_object(
      'from', to_jsonb(existing) -> k,
      'to', to_jsonb(rec) -> k
    ));
  end loop;

  perform public.ai_audit(actor, 'ai_settings.model_update', 'ai_model', p_id,
    jsonb_build_object('model_id', existing.model_id, 'fields', diff));

  return public.ai_model_json(rec);
end;
$$;

-- `global` is the app-wide default; `provider` is the default within the model's provider.
create or replace function public.ai_admin_set_default_model(p_id uuid, p_scope text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  actor uuid := public.ai_require_admin();
  target public.ai_models;
begin
  if p_scope not in ('global', 'provider') then
    raise exception 'Scope must be global or provider' using errcode = '22023';
  end if;

  select * into target from public.ai_models where id = p_id for update;
  if not found then
    raise exception 'Model not found' using errcode = 'P0002';
  end if;
  if not target.enabled then
    raise exception 'Turn the model on before making it a default' using errcode = '23514';
  end if;

  -- Clear the old flag first: both flags are guarded by partial unique indexes.
  if p_scope = 'global' then
    update public.ai_models set is_default = false where is_default and id <> p_id;
    update public.ai_models set is_default = true, updated_by = actor, updated_at = timezone('utc'::text, now()) where id = p_id;
  else
    update public.ai_models set is_provider_default = false
    where provider = target.provider and is_provider_default and id <> p_id;
    update public.ai_models set is_provider_default = true, updated_by = actor, updated_at = timezone('utc'::text, now()) where id = p_id;
  end if;

  perform public.ai_audit(actor, 'ai_settings.default_change', 'ai_model', p_id,
    jsonb_build_object('scope', p_scope, 'provider', target.provider, 'model_id', target.model_id));

  return public.ai_admin_get_settings();
end;
$$;

create or replace function public.ai_admin_delete_model(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  actor uuid := public.ai_require_admin();
  existing public.ai_models;
begin
  select * into existing from public.ai_models where id = p_id for update;
  if not found then
    raise exception 'Model not found' using errcode = 'P0002';
  end if;
  if not existing.is_custom then
    raise exception 'Built-in models cannot be deleted. Turn them off instead' using errcode = '23514';
  end if;
  if existing.is_default or existing.is_provider_default then
    raise exception 'Choose another default model before deleting this one' using errcode = '23514';
  end if;

  delete from public.ai_models where id = p_id;

  perform public.ai_audit(actor, 'ai_settings.model_delete', 'ai_model', p_id,
    jsonb_build_object('provider', existing.provider, 'model_id', existing.model_id));

  return jsonb_build_object('success', true);
end;
$$;

-- ------------------------------------------------------------------------------
-- 5. SERVICE RPCs (Edge Functions only, via the service_role key)
-- ------------------------------------------------------------------------------
-- The decrypted key for one provider, or null when missing or disabled.
create or replace function public.ai_service_get_provider_key(p_provider public.ai_provider)
returns text
language sql
stable
security definer
set search_path = public, vault
as $$
  select ds.decrypted_secret
  from public.ai_credentials c
  join vault.decrypted_secrets ds on ds.id = c.vault_secret_id
  where c.provider = p_provider and c.enabled;
$$;

-- The model to call (the app default, or a provider's default) with its key.
-- Null when no enabled model has a usable key.
create or replace function public.ai_service_runtime_config(p_provider public.ai_provider default null)
returns jsonb
language sql
stable
security definer
set search_path = public, vault
as $$
  select jsonb_build_object(
    'provider', m.provider,
    'model_id', m.model_id,
    'display_name', m.display_name,
    'input_price_per_mtok', trim_scale(m.input_price_per_mtok)::text,
    'output_price_per_mtok', trim_scale(m.output_price_per_mtok)::text,
    'cached_input_price_per_mtok', case when m.cached_input_price_per_mtok is null then null
                                        else trim_scale(m.cached_input_price_per_mtok)::text end,
    'api_key', ds.decrypted_secret
  )
  from public.ai_models m
  join public.ai_credentials c on c.provider = m.provider and c.enabled
  join vault.decrypted_secrets ds on ds.id = c.vault_secret_id
  where m.enabled
    and ds.decrypted_secret is not null
    and case when p_provider is null then m.is_default
             else m.provider = p_provider and m.is_provider_default end
  limit 1;
$$;

create or replace function public.ai_service_record_test(p_provider public.ai_provider, p_ok boolean)
returns void
language sql
security definer
set search_path = public
as $$
  update public.ai_credentials
  set last_tested_at = timezone('utc'::text, now()), last_test_ok = p_ok
  where provider = p_provider;
$$;

create or replace function public.ai_service_record_usage(
  p_user_id uuid,
  p_provider public.ai_provider,
  p_model_id text,
  p_feature text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_ok boolean default true
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.ai_models;
  cost numeric := 0;
begin
  select * into m from public.ai_models where provider = p_provider and model_id = p_model_id;
  if found then
    cost := (greatest(coalesce(p_input_tokens, 0), 0) * m.input_price_per_mtok
           + greatest(coalesce(p_output_tokens, 0), 0) * m.output_price_per_mtok) / 1000000;
  end if;

  insert into public.ai_usage_events (user_id, provider, model_id, feature, input_tokens, output_tokens, cost_usd, ok)
  values (p_user_id, p_provider, p_model_id, left(coalesce(p_feature, 'unknown'), 60),
          greatest(coalesce(p_input_tokens, 0), 0), greatest(coalesce(p_output_tokens, 0), 0),
          round(cost, 6), coalesce(p_ok, true));
end;
$$;

-- ------------------------------------------------------------------------------
-- 6. STARTER MODEL CATALOG
-- ------------------------------------------------------------------------------
-- Priced from each provider's published API pricing on 2026-12-19. Prices change:
-- existing rows are never overwritten, so prices edited in the app survive a
-- re-run. Defaults are only assigned where none exists yet.
insert into public.ai_models
  (provider, model_id, display_name, input_price_per_mtok, output_price_per_mtok,
   cached_input_price_per_mtok, context_window, notes)
values
  ('ANTHROPIC', 'claude-fable-5-2',  'Claude Fable 5.2',  8,   40,  0.2,  1000000, null),
  ('ANTHROPIC', 'claude-opus-5-5',   'Claude Opus 5.5',   4,   20,  0.2,  1000000, null),
  ('ANTHROPIC', 'claude-sonnet-5-5', 'Claude Sonnet 5.5', 2,   10,  0.1,  1000000, null),
  ('ANTHROPIC', 'claude-haiku-5-5',  'Claude Haiku 5.5',  0.1, 0.5, null, 1000000, 'Price is for prompts up to 100K tokens; longer prompts cost more.'),
  ('OPENAI', 'gpt-6.3-astra', 'GPT-6.3 Astra', 8,   40,  0.4,  null, null),
  ('OPENAI', 'gpt-6.2-sol',   'GPT-6.2 Sol',   2,   10,  0.1,  null, null),
  ('OPENAI', 'gpt-6.1-terra', 'GPT-6.1 Terra', 1,   5,   0.05, null, null),
  ('OPENAI', 'gpt-6-luna',    'GPT-6 Luna',    0.1, 0.5, 0.01, null, null),
  ('OPENAI', 'gpt-5.5',       'GPT-5.5',       5,   30,  null, null, 'Standard rate for requests up to 272K input tokens.'),
  ('GEMINI', 'gemini-3.1-pro-preview', 'Gemini 3.1 Pro (preview)', 2,   12,  null, null, 'Prompts over 200K tokens cost $4 input and $18 output.'),
  ('GEMINI', 'gemini-3-flash-preview', 'Gemini 3 Flash (preview)', 0.5, 3,   null, null, null),
  ('GEMINI', 'gemini-3.5-flash-lite',  'Gemini 3.5 Flash-Lite',    0.3, 2.5, null, null, null),
  ('GEMINI', 'gemini-2.5-flash-lite',  'Gemini 2.5 Flash-Lite',    0.1, 0.4, null, null, null)
on conflict (provider, model_id) do nothing;

update public.ai_models m
set is_provider_default = true
from (values ('ANTHROPIC', 'claude-sonnet-5-5'), ('OPENAI', 'gpt-6.2-sol'), ('GEMINI', 'gemini-3-flash-preview'))
  as d(provider, model_id)
where m.provider = d.provider::public.ai_provider
  and m.model_id = d.model_id
  and m.enabled
  and not exists (
    select 1 from public.ai_models o where o.provider = m.provider and o.is_provider_default
  );

update public.ai_models
set is_default = true
where provider = 'ANTHROPIC' and model_id = 'claude-sonnet-5-5' and enabled
  and not exists (select 1 from public.ai_models where is_default);

-- ------------------------------------------------------------------------------
-- 7. FUNCTION GRANTS
-- ------------------------------------------------------------------------------
do $$
declare
  fn text;
begin
  -- Internal helpers: nobody calls these directly.
  foreach fn in array array[
    'public.ai_require_admin()',
    'public.ai_key_secret_name(public.ai_provider)',
    'public.ai_audit(uuid,text,text,uuid,jsonb)',
    'public.ai_model_json(public.ai_models)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', fn);
  end loop;

  -- Signed-in users: the admin check runs inside each function.
  foreach fn in array array[
    'public.is_app_admin()',
    'public.ai_admin_get_settings()',
    'public.ai_admin_update_provider(public.ai_provider,text,boolean,boolean)',
    'public.ai_admin_create_model(public.ai_provider,text,text,numeric,numeric,numeric,integer,text,boolean)',
    'public.ai_admin_update_model(uuid,jsonb)',
    'public.ai_admin_set_default_model(uuid,text)',
    'public.ai_admin_delete_model(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;

  -- Edge Functions only: these return or write secrets and usage.
  foreach fn in array array[
    'public.ai_service_get_provider_key(public.ai_provider)',
    'public.ai_service_runtime_config(public.ai_provider)',
    'public.ai_service_record_test(public.ai_provider,boolean)',
    'public.ai_service_record_usage(uuid,public.ai_provider,text,text,integer,integer,boolean)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;

commit;
