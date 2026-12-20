-- Keep invoice settlement view access aligned with the authenticated UI.
-- The view is SECURITY INVOKER; no Edge Function or backend caller uses it.
-- service_role has no need for this grant and can query base tables directly.
begin;

revoke select on public.invoice_settlement_status from anon, service_role;
grant select on public.invoice_settlement_status to authenticated;

commit;
