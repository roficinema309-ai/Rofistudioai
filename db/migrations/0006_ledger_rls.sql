-- ---------------------------------------------------------------------------
-- 0006: protect the migration ledger itself.
--
-- schema_migrations is created by the migration runner *before* 0002 runs, so
-- the RLS pass in 0002 never covered it and `npm run verify:db` correctly
-- flagged it as the only public table without row level security. It holds no
-- user data, but the API role must not be able to rewrite or erase the record
-- of which migrations have been applied.
--
-- RLS is enabled but not FORCEd: the migration runner and the health endpoint
-- read it as the owning session role, while the per-request API role only gets
-- SELECT. Policy creation is guarded because a managed database may deny
-- CREATEROLE, in which case 0005 could not create rofi_app either.
-- ---------------------------------------------------------------------------

alter table public.schema_migrations enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'rofi_app') then
    if not exists (
      select 1
        from pg_policies
       where schemaname = 'public'
         and tablename = 'schema_migrations'
         and policyname = 'schema_migrations_read'
    ) then
      create policy schema_migrations_read on public.schema_migrations
        for select to rofi_app using (true);
    end if;
  end if;
end
$$;
