-- Preserve exact purchase tax/discount ordering while keeping register aggregates set-based.
create or replace view public.invoice_register
with (security_barrier=true,security_invoker=true)
as
with register_docs as materialized (
  select d.id,d.organization_id,d.branch_id,d.document_type,d.document_number,d.document_date,d.status,
    d.party_id,d.currency_code,d.due_date,d.notes,d.tax_amount,d.header_discount_amount
  from public.documents d
  where d.document_type=any(array['sales_invoice'::text,'purchase_invoice'::text])
    and (
      d.document_type='sales_invoice' and private.has_any_permission(array['sales.view','sales.create','sales.post','sales.manage','reports.view'],d.branch_id)
      or d.document_type='purchase_invoice' and private.has_any_permission(array['purchases.view','purchases.create','purchases.receive','purchases.manage','reports.view'],d.branch_id)
    )
), settlement_rows as materialized (
  select ss.invoice_document_id,ss.invoice_total,ss.paid_amount,ss.returned_amount,ss.outstanding_amount,ss.payment_status
  from public.invoice_settlement_status ss
), line_aggregates as materialized (
  select d.id as document_id,
    coalesce(sum(dl.line_total),0) as line_subtotal,
    greatest(coalesce(sum(dl.line_total),0)-coalesce(d.header_discount_amount,0),0) as invoice_total,
    string_agg(concat_ws(' ',pr.sku,pr.name_ar,pr.name_en,pr.barcode),' ') as product_search
  from register_docs d
  left join public.document_lines dl on dl.document_id=d.id
  left join public.products pr on pr.id=dl.product_id
  group by d.id,d.header_discount_amount
), purchase_docs as materialized (
  select d.id,d.branch_id,d.document_number,d.currency_code
  from register_docs d
  where d.document_type='purchase_invoice' and d.status='posted' and d.document_number ~ '^[0-9]+$'
), purchase_companions as materialized (
  select d.id as document_id,d.branch_id,j.id as journal_id
  from purchase_docs d join public.journals j
    on j.branch_id=d.branch_id and j.status='posted' and j.journal_number='MGRJV-P'||d.document_number
), purchase_linked_journals as (
  select document_id,journal_id from purchase_companions
  union
  select c.document_id,j.id from purchase_companions c
    join public.journals j on j.reversal_of=c.journal_id and j.branch_id=c.branch_id and j.status='posted'
  union
  select d.id,j.id from purchase_docs d join purchase_companions c on c.document_id=d.id
    join public.journals j on j.branch_id=d.branch_id and j.status='posted'
    and substring(j.description from '^Reversal of MGRJV-P([0-9]+)[[:space:]]—')=d.document_number
), purchase_grouped_costs as materialized (
  select l.document_id,jl.account_id,jl.account_code::text as account_code,
    coalesce(jl.currency_code::text,'') as currency_code,
    sum(coalesce(jl.debit,0)-coalesce(jl.credit,0)) as amount
  from purchase_linked_journals l join public.journal_lines jl on jl.journal_id=l.journal_id
  group by l.document_id,jl.account_id,jl.account_code,jl.currency_code
  having abs(sum(coalesce(jl.debit,0)-coalesce(jl.credit,0)))>0.005
), purchase_costs as materialized (
  select d.id as document_id,
    coalesce(sum(g.amount) filter(where g.account_code<>'2100' and g.account_code<>'6120'
      and (g.currency_code='' or g.currency_code=d.currency_code or d.currency_code is null)),0) as additional_cost
  from purchase_docs d left join purchase_grouped_costs g on g.document_id=d.id
  group by d.id
)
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
  case when d.document_type='purchase_invoice'
    then greatest(coalesce(s.invoice_total,coalesce(lines.line_subtotal,0)-coalesce(d.header_discount_amount,0)+coalesce(d.tax_amount,0),0)+coalesce(pc.additional_cost,0),0)::numeric(20,4)
    else coalesce(s.invoice_total,lines.invoice_total,0)::numeric(20,4)
  end as invoice_total,
  coalesce(s.paid_amount,0)::numeric(20,4) as paid_amount,
  coalesce(s.returned_amount,0)::numeric(20,4) as returned_amount,
  case when d.document_type='purchase_invoice'
    then greatest(coalesce(s.outstanding_amount,coalesce(lines.line_subtotal,0)-coalesce(d.header_discount_amount,0)+coalesce(d.tax_amount,0))+coalesce(pc.additional_cost,0),0)::numeric(20,4)
    else coalesce(s.outstanding_amount,0)::numeric(20,4)
  end as outstanding_amount,
  case when d.document_type='purchase_invoice' and s.invoice_document_id is not null then
    case when greatest(coalesce(s.outstanding_amount,0)+coalesce(pc.additional_cost,0),0)<=0.005 then 'settled'::text
      when coalesce(s.paid_amount,0)>0 or coalesce(s.returned_amount,0)>0 then 'partial'::text
      else 'unpaid'::text end
    else s.payment_status end as payment_status,
  concat_ws(' ',d.document_number,p.party_code,p.name_ar,p.name_en,lines.product_search) as search_text,
  coalesce(d.header_discount_amount,0)::numeric(20,4) as header_discount_amount
from register_docs d
left join public.parties p on p.id=d.party_id
left join public.sales_invoices si on si.document_id=d.id and d.document_type='sales_invoice'
left join public.purchase_invoices pi on pi.document_id=d.id and d.document_type='purchase_invoice'
left join public.warehouses w on w.id=coalesce(si.warehouse_id,pi.warehouse_id)
left join settlement_rows s on s.invoice_document_id=d.id
left join line_aggregates lines on lines.document_id=d.id
left join purchase_costs pc on pc.document_id=d.id;
