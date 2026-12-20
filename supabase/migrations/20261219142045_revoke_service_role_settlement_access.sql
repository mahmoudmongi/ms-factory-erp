-- Keep settlement helpers and RPCs user-scoped; the service_role key is not
-- an application authorization identity and must not bypass these guards.
begin;

revoke all on function private.invoice_paid_amount(uuid) from service_role;
revoke all on function private.invoice_returned_amount(uuid) from service_role;
revoke all on function private.invoice_refunded_amount(uuid) from service_role;
revoke all on function private.invoice_manual_settlement_pool(uuid,uuid,text) from service_role;

revoke all on function public.dashboard_invoice_outstanding(uuid,date) from service_role;
revoke all on function public.invoice_settlement_for_branch(uuid,uuid,uuid[],boolean,integer,integer) from service_role;
revoke all on public.invoice_settlement_status from service_role;

commit;
