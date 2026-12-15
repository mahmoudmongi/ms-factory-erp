-- report_returnable_invoices: posted invoices that still have returnable
-- quantity, for the returns register's invoice picker. Replaces downloading
-- every posted invoice plus every returnable allocation row in the branch
-- to derive the same set in the browser. Allocations themselves are now
-- fetched for the single selected invoice only (client side).
-- Parity is asserted in tests/db/report-aggregates.test.mjs.

create or replace function public.report_returnable_invoices(
  p_branch_id uuid,
  p_kind text
)
returns table(
  id uuid,
  document_number text,
  document_date date,
  party_id uuid
)
language plpgsql stable security invoker set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null or p_kind not in ('sales','purchase') then
    raise exception 'A valid branch and kind are required' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','sales.view','sales.create','purchases.view','purchases.create'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  select d.id, d.document_number::text, d.document_date, d.party_id
  from public.documents d
  where d.branch_id = p_branch_id
    and d.status = 'posted'
    and d.document_type = 'sales_invoice'
    and p_kind = 'sales'
    and exists (
      select 1 from public.sales_returnable_allocations a
      where a.invoice_document_id = d.id and a.available_quantity > 0
    )
  union all
  select d.id, d.document_number::text, d.document_date, d.party_id
  from public.documents d
  where d.branch_id = p_branch_id
    and d.status = 'posted'
    and d.document_type = 'purchase_invoice'
    and p_kind = 'purchase'
    and exists (
      select 1 from public.purchase_returnable_allocations a
      where a.invoice_document_id = d.id and a.available_quantity > 0
    )
  order by document_date desc, id asc;
end;
$function$;

revoke all on function public.report_returnable_invoices(uuid,text) from public, anon;
grant execute on function public.report_returnable_invoices(uuid,text) to authenticated;
