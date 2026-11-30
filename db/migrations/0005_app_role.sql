-- ---------------------------------------------------------------------------
-- 0005: dedicated non-privileged application role.
--
-- PostgreSQL always exempts superusers and roles with BYPASSRLS from row level
-- security, and a table owner bypasses it too unless FORCE is set. Managed
-- providers frequently hand out a superuser or owner connection string, which
-- silently disables every policy written in 0002 even though it is FORCEd.
--
-- This migration creates a NOLOGIN role with exactly the privileges the API
-- needs. User-scoped transactions switch to it with SET LOCAL ROLE, so the
-- effective user is neither superuser, BYPASSRLS, nor the table owner and the
-- policies actually apply. Trusted contexts (auth lookups, the worker, owner
-- operations) keep the session role.
--
-- Creation is best-effort: on a managed database where the connecting role may
-- not hold CREATEROLE the migration must not block the whole deployment. The
-- API logs a warning in that case instead of pretending RLS is enforced.
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'rofi_app') then
    begin
      create role rofi_app nologin;
    exception
      when insufficient_privilege then
        raise warning 'rofi_app role could not be created; row level security will rely on the connecting role';
    end;
  end if;
end
$$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'rofi_app') then
    execute 'grant usage on schema public to rofi_app';
    execute 'grant select, insert, update, delete on all tables in schema public to rofi_app';
    execute 'grant usage, select on all sequences in schema public to rofi_app';
    execute 'grant execute on all functions in schema public to rofi_app';

    -- Tables and functions added by later migrations are covered automatically.
    execute 'alter default privileges in schema public grant select, insert, update, delete on tables to rofi_app';
    execute 'alter default privileges in schema public grant usage, select on sequences to rofi_app';
    execute 'alter default privileges in schema public grant execute on functions to rofi_app';

    -- The API's connecting role must be allowed to SET ROLE into it.
    begin
      execute format('grant rofi_app to %I', current_user);
    exception
      when insufficient_privilege then
        raise warning 'rofi_app could not be granted to the connecting role; SET ROLE will fall back';
    end;
  end if;
end
$$;
