-- Expose only the posted allocation total to users who can view the linked invoice.
create or replace function private.invoice_paid_amount(p_invoice_document_id uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare v_invoice public.documents%rowtype;v_paid numeric;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_invoice from public.documents
 where id=p_invoice_document_id and document_type in ('sales_invoice','purchase_invoice') and status='posted';
 if not found then return 0; end if;
 if v_invoice.document_type='sales_invoice' then
  if not private.has_any_permission(array['sales.view','sales.create','sales.post'],v_invoice.branch_id) then
   raise exception 'You do not have permission to view this invoice settlement' using errcode='42501';
  end if;
  select coalesce(sum(a.allocated_amount),0) into v_paid
  from public.cash_document_allocations a
  join public.cash_documents cd on cd.id=a.cash_document_id
  where a.invoice_document_id=p_invoice_document_id and cd.status='posted' and cd.document_type='receipt';
 else
  if not private.has_any_permission(array['purchases.view','purchases.create','purchases.post'],v_invoice.branch_id) then
   raise exception 'You do not have permission to view this invoice settlement' using errcode='42501';
  end if;
  select coalesce(sum(a.allocated_amount),0) into v_paid
  from public.cash_document_allocations a
  join public.cash_documents cd on cd.id=a.cash_document_id
  where a.invoice_document_id=p_invoice_document_id and cd.status='posted' and cd.document_type='payment';
 end if;
 return coalesce(v_paid,0);
end;
$function$;

revoke all on function private.invoice_paid_amount(uuid) from public,anon;
grant execute on function private.invoice_paid_amount(uuid) to authenticated;

drop policy if exists sales_returns_select on public.sales_returns;
create policy sales_returns_select on public.sales_returns
for select to authenticated
using (
 private.has_any_permission(array['sales.view','sales.manage','sales.create','sales.post'],branch_id)
 or private.has_permission('reports.view',branch_id)
);

drop policy if exists purchase_returns_select on public.purchase_returns;
create policy purchase_returns_select on public.purchase_returns
for select to authenticated
using (
 private.has_any_permission(array['purchases.view','purchases.manage','purchases.create','purchases.post'],branch_id)
 or private.has_permission('reports.view',branch_id)
);

-- Secure, branch-authorized invoice settlement summary for sales and purchase lists.
-- All amounts are expressed in the invoice currency, matching the voucher allocations.
create or replace view public.invoice_settlement_status
with (security_barrier=true, security_invoker=true) as
select
 d.id as invoice_document_id,
 d.organization_id,
 d.branch_id,
 d.document_type,
 d.party_id,
 d.currency_code,
 d.document_date,
 d.due_date,
 coalesce(lines.invoice_total,0)::numeric(20,4) as invoice_total,
 least(coalesce(payments.paid_amount,0),greatest(coalesce(lines.invoice_total,0)-coalesce(returns.returned_amount,0),0))::numeric(20,4) as paid_amount,
 least(coalesce(returns.returned_amount,0),coalesce(lines.invoice_total,0))::numeric(20,4) as returned_amount,
 greatest(coalesce(lines.invoice_total,0)-coalesce(payments.paid_amount,0)-coalesce(returns.returned_amount,0),0)::numeric(20,4) as outstanding_amount,
 case
  when coalesce(lines.invoice_total,0)<=coalesce(payments.paid_amount,0)+coalesce(returns.returned_amount,0)+0.005 then 'settled'
  when coalesce(payments.paid_amount,0)>0 or coalesce(returns.returned_amount,0)>0 then 'partial'
  else 'unpaid'
 end as payment_status
from public.documents d
left join lateral (
 select coalesce(sum(dl.line_total),0) as invoice_total
 from public.document_lines dl where dl.document_id=d.id
) lines on true
left join lateral (
 select private.invoice_paid_amount(d.id) as paid_amount
) payments on true
left join lateral (
 select case when d.document_type='sales_invoice' then
   coalesce((select sum(r.total_amount) from public.sales_returns r
    where r.sales_invoice_document_id=d.id and r.status='posted'),0)
  else
   coalesce((select sum(r.total_amount) from public.purchase_returns r
    where r.purchase_invoice_document_id=d.id and r.status='posted'),0)
 end as returned_amount
) returns on true
where d.status='posted'
 and d.document_type in ('sales_invoice','purchase_invoice')
 and (
  (d.document_type='sales_invoice'
   and exists(select 1 from public.sales_invoices si where si.document_id=d.id and si.journal_id is not null)
   and private.has_any_permission(array['sales.view','sales.create','sales.post'],d.branch_id))
  or
  (d.document_type='purchase_invoice'
   and exists(select 1 from public.purchase_invoices pi where pi.document_id=d.id and pi.journal_id is not null)
   and private.has_any_permission(array['purchases.view','purchases.create','purchases.post'],d.branch_id))
 );

revoke all on public.invoice_settlement_status from anon,public;
grant select on public.invoice_settlement_status to authenticated;
