-- Disable legacy Manager import SECURITY DEFINER entry points that are
-- not part of the current application source. They embed historical org/branch
-- identifiers and have no auth.uid()/permission guard. Preserve owner (postgres)
-- execution for controlled DBA recovery only; remove all app-role entry points.
begin;

do $migration$
declare
  r record;
begin
  for r in
    select n.nspname, p.proname, pg_catalog.oidvectortypes(p.proargtypes) as argtypes
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='private'
      and p.proname like 'mgr_import_%'
      and p.prosecdef
  loop
    execute format(
      'revoke all on function %I.%I(%s) from public, anon, authenticated, service_role',
      r.nspname, r.proname, r.argtypes
    );
  end loop;
end;
$migration$;

commit;
