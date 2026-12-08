-- Server-side invoice register for both sales and purchase workflows.
-- The view is invoker-secured so source-table RLS and branch permissions remain effective.
create or replace view public.invoice_register
with (security_barrier=true, security_invoker=true) as
select
 d.id as document_id,
 d.organization_id,
 d.branch_id,
 d.document_type,
 d.document_number,
 d.document_date,
 d.status,
 d.party_id,
 p.party_code,
 p.name_ar as party_name_ar,
 p.name_en as party_name_en,
 d.currency_code,
 d.due_date,
 d.notes,
 coalesce(si.warehouse_id,pi.warehouse_id) as warehouse_id,
 w.name_ar as warehouse_name_ar,
 w.name_en as warehouse_name_en,
 coalesce(si.journal_id,pi.journal_id) as journal_id,
 coalesce(s.invoice_total,lines.invoice_total,0)::numeric(20,4) as invoice_total,
 coalesce(s.paid_amount,0)::numeric(20,4) as paid_amount,
 coalesce(s.returned_amount,0)::numeric(20,4) as returned_amount,
 coalesce(s.outstanding_amount,0)::numeric(20,4) as outstanding_amount,
 s.payment_status,
 concat_ws(' ',d.document_number,p.party_code,p.name_ar,p.name_en,lines.product_search) as search_text
from public.documents d
left join public.parties p on p.id=d.party_id
left join public.sales_invoices si on si.document_id=d.id and d.document_type='sales_invoice'
left join public.purchase_invoices pi on pi.document_id=d.id and d.document_type='purchase_invoice'
left join public.warehouses w on w.id=coalesce(si.warehouse_id,pi.warehouse_id)
left join public.invoice_settlement_status s on s.invoice_document_id=d.id
left join lateral (
 select coalesce(sum(dl.line_total),0) as invoice_total,
        string_agg(concat_ws(' ',pr.sku,pr.name_ar,pr.name_en,pr.barcode), ' ') as product_search
 from public.document_lines dl
 left join public.products pr on pr.id=dl.product_id
 where dl.document_id=d.id
) lines on true
where d.document_type in ('sales_invoice','purchase_invoice')
 and (
  (d.document_type='sales_invoice' and private.has_any_permission(array['sales.view','sales.create','sales.post','sales.manage','reports.view'],d.branch_id))
  or
  (d.document_type='purchase_invoice' and private.has_any_permission(array['purchases.view','purchases.create','purchases.receive','purchases.manage','reports.view'],d.branch_id))
 );

create or replace view public.purchase_invoice_source_reservations
with (security_barrier=true, security_invoker=true) as
select d.branch_id,a.receipt_line_id as source_line_id,
       sum(a.quantity)::numeric(20,4) as reserved_quantity
from public.purchase_invoice_allocations a
join public.document_lines dl on dl.id=a.invoice_line_id
join public.documents d on d.id=dl.document_id
where d.document_type='purchase_invoice'
 and d.status in ('draft','posted')
 and a.receipt_line_id is not null
 and private.has_any_permission(array['purchases.view','purchases.create','purchases.receive','purchases.manage'],d.branch_id)
group by d.branch_id,a.receipt_line_id;

create or replace view public.sales_invoice_source_reservations
with (security_barrier=true, security_invoker=true) as
select d.branch_id,a.delivery_line_id as source_line_id,
       sum(a.quantity)::numeric(20,4) as reserved_quantity
from public.sales_invoice_allocations a
join public.document_lines dl on dl.id=a.invoice_line_id
join public.documents d on d.id=dl.document_id
where d.document_type='sales_invoice'
 and d.status in ('draft','posted')
 and a.delivery_line_id is not null
 and private.has_any_permission(array['sales.view','sales.create','sales.post','sales.manage'],d.branch_id)
group by d.branch_id,a.delivery_line_id;

revoke all on public.invoice_register,public.purchase_invoice_source_reservations,public.sales_invoice_source_reservations from anon,public;
grant select on public.invoice_register,public.purchase_invoice_source_reservations,public.sales_invoice_source_reservations to authenticated;
