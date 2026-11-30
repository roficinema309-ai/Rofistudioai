-- 0002_rls.sql
-- Row level security.
--
-- The API server sets two transaction-scoped GUCs before running queries:
--   app.user_id  -> uuid of the authenticated user (empty when anonymous)
--   app.is_owner -> 'on' when that user holds the owner role (verified server side)
--   app.system   -> 'on' only for trusted server internals (auth lookups, workers)
--
-- FORCE ROW LEVEL SECURITY is used so the table owner is scoped as well.
-- NOTE: PostgreSQL superusers bypass RLS. Point DATABASE_URL at a dedicated
-- non-superuser role in production (see scripts/create-app-role.sql).

create or replace function app_current_user() returns uuid
language sql stable as $$
  select nullif(current_setting('app.user_id', true), '')::uuid
$$;

create or replace function app_is_system() returns boolean
language sql stable as $$
  select coalesce(current_setting('app.system', true) = 'on', false)
$$;

create or replace function app_is_owner() returns boolean
language sql stable as $$
  select coalesce(current_setting('app.is_owner', true) = 'on', false)
$$;

-- ---------------------------------------------------------------------------
-- identity
-- ---------------------------------------------------------------------------
alter table users enable row level security;
alter table users force row level security;
drop policy if exists users_select on users;
create policy users_select on users for select
  using (app_is_system() or app_is_owner() or id = app_current_user());
drop policy if exists users_insert on users;
create policy users_insert on users for insert
  with check (app_is_system());
drop policy if exists users_update on users;
create policy users_update on users for update
  using (app_is_system() or app_is_owner() or id = app_current_user())
  with check (app_is_system() or app_is_owner() or id = app_current_user());
drop policy if exists users_delete on users;
create policy users_delete on users for delete
  using (app_is_system() or app_is_owner());

-- Privilege escalation guard: only a trusted context may change role/status.
create or replace function users_guard_privileges() returns trigger
language plpgsql as $$
begin
  if new.role <> old.role and not (app_is_system() or app_is_owner()) then
    raise exception 'role_change_forbidden';
  end if;
  if new.status <> old.status and not (app_is_system() or app_is_owner()) then
    raise exception 'status_change_forbidden';
  end if;
  if new.email <> old.email and not (app_is_system() or app_is_owner()) then
    raise exception 'email_change_forbidden';
  end if;
  return new;
end;
$$;
drop trigger if exists users_guard_privileges_trg on users;
create trigger users_guard_privileges_trg
  before update on users for each row execute function users_guard_privileges();

alter table profiles enable row level security;
alter table profiles force row level security;
drop policy if exists profiles_access on profiles;
create policy profiles_access on profiles for all
  using (app_is_system() or app_is_owner() or user_id = app_current_user())
  with check (app_is_system() or app_is_owner() or user_id = app_current_user());

alter table sessions enable row level security;
alter table sessions force row level security;
drop policy if exists sessions_system on sessions;
create policy sessions_system on sessions for all
  using (app_is_system() or app_is_owner())
  with check (app_is_system() or app_is_owner());

-- ---------------------------------------------------------------------------
-- billing
-- ---------------------------------------------------------------------------
-- Plans are public pricing data (no secrets).
alter table plans enable row level security;
alter table plans force row level security;
drop policy if exists plans_public_read on plans;
create policy plans_public_read on plans for select using (true);
drop policy if exists plans_admin_write on plans;
create policy plans_admin_write on plans for all
  using (app_is_system() or app_is_owner())
  with check (app_is_system() or app_is_owner());

alter table subscriptions enable row level security;
alter table subscriptions force row level security;
drop policy if exists subscriptions_access on subscriptions;
create policy subscriptions_access on subscriptions for all
  using (app_is_system() or app_is_owner() or user_id = app_current_user())
  with check (app_is_system() or app_is_owner() or user_id = app_current_user());

alter table invoices enable row level security;
alter table invoices force row level security;
drop policy if exists invoices_access on invoices;
create policy invoices_access on invoices for all
  using (app_is_system() or app_is_owner() or user_id = app_current_user())
  with check (app_is_system() or app_is_owner() or user_id = app_current_user());

-- ---------------------------------------------------------------------------
-- production hierarchy + media + character bible
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'projects', 'episodes', 'scenes', 'shots', 'storyboards', 'assets',
    'characters', 'character_assets', 'timelines', 'timeline_clips', 'renders'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('drop policy if exists %I on %I', t || '_owner_access', t);
    execute format($f$
      create policy %I on %I for all
        using (app_is_system() or app_is_owner() or user_id = app_current_user())
        with check (app_is_system() or app_is_owner() or user_id = app_current_user())
    $f$, t || '_owner_access', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- generation jobs + credit ledger
-- ---------------------------------------------------------------------------
alter table generation_jobs enable row level security;
alter table generation_jobs force row level security;
drop policy if exists generation_jobs_access on generation_jobs;
create policy generation_jobs_access on generation_jobs for all
  using (app_is_system() or app_is_owner() or user_id = app_current_user())
  with check (app_is_system() or app_is_owner() or user_id = app_current_user());

alter table credit_ledger enable row level security;
alter table credit_ledger force row level security;
-- Users may read their own history; only trusted contexts may write.
drop policy if exists credit_ledger_read on credit_ledger;
create policy credit_ledger_read on credit_ledger for select
  using (app_is_system() or app_is_owner() or user_id = app_current_user());
drop policy if exists credit_ledger_write on credit_ledger;
create policy credit_ledger_write on credit_ledger for insert
  with check (app_is_system() or app_is_owner());

-- ---------------------------------------------------------------------------
-- provider / model registry / settings
-- ---------------------------------------------------------------------------
alter table provider_config enable row level security;
alter table provider_config force row level security;
-- Credentials live here: only trusted server contexts and the owner may read.
drop policy if exists provider_config_read on provider_config;
create policy provider_config_read on provider_config for select
  using (app_is_system() or app_is_owner());
drop policy if exists provider_config_write on provider_config;
create policy provider_config_write on provider_config for all
  using (app_is_system() or app_is_owner())
  with check (app_is_system() or app_is_owner());

alter table model_registry enable row level security;
alter table model_registry force row level security;
drop policy if exists model_registry_read on model_registry;
create policy model_registry_read on model_registry for select
  using (app_current_user() is not null or app_is_system() or app_is_owner());
drop policy if exists model_registry_write on model_registry;
create policy model_registry_write on model_registry for all
  using (app_is_system() or app_is_owner())
  with check (app_is_system() or app_is_owner());

alter table system_settings enable row level security;
alter table system_settings force row level security;
drop policy if exists system_settings_read on system_settings;
create policy system_settings_read on system_settings for select
  using (app_current_user() is not null or app_is_system() or app_is_owner());
drop policy if exists system_settings_write on system_settings;
create policy system_settings_write on system_settings for all
  using (app_is_system() or app_is_owner())
  with check (app_is_system() or app_is_owner());

-- ---------------------------------------------------------------------------
-- platform operations
-- ---------------------------------------------------------------------------
alter table audit_logs enable row level security;
alter table audit_logs force row level security;
drop policy if exists audit_logs_read on audit_logs;
create policy audit_logs_read on audit_logs for select
  using (app_is_system() or app_is_owner());
drop policy if exists audit_logs_insert on audit_logs;
create policy audit_logs_insert on audit_logs for insert
  with check (app_is_system() or app_is_owner());

create or replace function audit_logs_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_logs_append_only';
end;
$$;
drop trigger if exists audit_logs_no_change on audit_logs;
create trigger audit_logs_no_change
  before update or delete on audit_logs
  for each row execute function audit_logs_immutable();

alter table rate_limits enable row level security;
alter table rate_limits force row level security;
drop policy if exists rate_limits_system on rate_limits;
create policy rate_limits_system on rate_limits for all
  using (app_is_system()) with check (app_is_system());
