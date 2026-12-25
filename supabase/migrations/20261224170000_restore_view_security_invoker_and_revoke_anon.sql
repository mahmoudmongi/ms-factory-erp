-- 20261223150000_schema_parity_union recreated every public view with a plain
-- `create or replace view`, and PostgreSQL drops reloptions when the WITH clause
-- is omitted. Six views therefore lost security_invoker (two also lost
-- security_barrier), so they executed with owner rights and bypassed RLS.
--
-- This restores exactly the options each view's own definition declared. It is
-- metadata-only: no view definition, row, table grant or business value changes.
-- It also removes the stray anon EXECUTE that the live project carried on a
-- public helper (the migration history already revokes it, so replay stays green).

begin;

alter view public.inventory_valuation set (security_invoker = true);
alter view public.product_register set (security_invoker = true, security_barrier = true);
alter view public.invoice_register set (security_invoker = true, security_barrier = true);
alter view public.invoice_settlement_status set (security_invoker = true, security_barrier = true);
alter view public.purchase_returnable_allocations set (security_invoker = true);
alter view public.sales_returnable_allocations set (security_invoker = true);

revoke all on function public.purchase_invoice_additional_cost_for_document(uuid, uuid) from public, anon;
grant execute on function public.purchase_invoice_additional_cost_for_document(uuid, uuid) to authenticated, service_role;

commit;
