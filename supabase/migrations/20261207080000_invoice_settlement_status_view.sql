-- Secure, branch-authorized invoice settlement summary for sales and purchase lists.
-- All amounts are expressed in the invoice currency, matching the voucher allocations.
create or replace view public.invoice_settlement_status
with (security_barrier=true) as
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
 select coalesce(sum(a.allocated_amount),0) as paid_amount
 from public.cash_document_allocations a
 join public.cash_documents cd on cd.id=a.cash_document_id
 where a.invoice_document_id=d.id
   and cd.status='posted'
   and cd.document_type=case when d.document_type='sales_invoice' then 'receipt' else 'payment' end
) payments on true
left join lateral (
 select coalesce(sum(r.total_amount),0) as returned_amount
 from public.sales_returns r
 where d.document_type='sales_invoice'
   and r.sales_invoice_document_id=d.id
   and r.status='posted'
 union all
 select coalesce(sum(r.total_amount),0) as returned_amount
 from public.purchase_returns r
 where d.document_type='purchase_invoice'
   and r.purchase_invoice_document_id=d.id
   and r.status='posted'
) returns on true
where d.status='posted'
 and d.document_type in ('sales_invoice','purchase_invoice')
 and (
  (d.document_type='sales_invoice'
   and exists(select 1 from public.sales_invoices si where si.document_id=d.id and si.journal_id is not null)
   and private.has_any_permission(array['sales.view','sales.manage','reports.view'],d.branch_id))
  or
  (d.document_type='purchase_invoice'
   and exists(select 1 from public.purchase_invoices pi where pi.document_id=d.id and pi.journal_id is not null)
   and private.has_any_permission(array['purchases.view','purchases.manage','reports.view'],d.branch_id))
 );

revoke all on public.invoice_settlement_status from anon,public;
grant select on public.invoice_settlement_status to authenticated;
