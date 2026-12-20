-- Retire legacy reasonless draft-line RPC entry points.
-- The application now uses the audited *_with_reason wrappers. The private
-- implementation functions remain callable by their SECURITY DEFINER owners
-- from the reasoned helpers, but no client/service role may call them directly.
begin;

do $migration$
declare
  r record;
begin
  for r in
    select n.nspname,p.proname,pg_catalog.oidvectortypes(p.proargtypes) as argtypes
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private')
      and p.proname in ('update_draft_invoice_line','update_draft_trade_document_line')
  loop
    execute format(
      'revoke all on function %I.%I(%s) from public, anon, authenticated, service_role',
      r.nspname,r.proname,r.argtypes
    );
  end loop;
end;
$migration$;

commit;
