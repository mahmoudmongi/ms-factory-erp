-- Recent-document rows must not mix two sources for the same invoice.
--
-- `total` came from document lines while `paid`/`outstanding` came from
-- invoice_settlement_for_branch, so a row could read "total 500, remaining
-- 3,125" whenever the settlement engine resolved a different invoice amount
-- (Test: 17 invoices whose companion journal carries additional cost). The
-- settlement row is now the single owner of the amount; lines remain the
-- fallback for documents the settlement engine does not cover (returns,
-- orders) and for invoices it has no row for.

CREATE OR REPLACE FUNCTION public.dashboard_recent_document_display(p_branch_id uuid, p_document_ids uuid[])
 RETURNS TABLE(document_id uuid, party_name_ar text, party_name_en text, warehouse_name_ar text, warehouse_name_en text, total numeric, paid numeric, outstanding numeric, payment_status text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with docs as materialized (
    select d.* from public.documents d where d.branch_id=p_branch_id and d.id=any(p_document_ids)
  ), lines as (
    select l.document_id,sum(l.line_total) as total from public.document_lines l
    join docs d on d.id=l.document_id group by l.document_id
  ), warehouses as (
    select d.id,coalesce(s.warehouse_id,p.warehouse_id,m.warehouse_id) as warehouse_id
    from docs d left join public.sales_invoices s on s.document_id=d.id
    left join public.purchase_invoices p on p.document_id=d.id
    left join lateral (
      select sm.warehouse_id from public.stock_movements sm
      where sm.branch_id=p_branch_id and sm.source_document_id=d.id and sm.warehouse_id is not null
      order by sm.id limit 1
    ) m on true
  ), settlements as materialized (
    select * from public.invoice_settlement_for_branch(p_branch_id,p_invoice_ids=>p_document_ids)
  )
  select d.id,p.name_ar::text,p.name_en::text,w.name_ar::text,w.name_en::text,
    coalesce(s.invoice_total,case when l.total is null then null else greatest(0,l.total-coalesce(d.header_discount_amount,0)) end),
    s.paid_amount,s.outstanding_amount,s.payment_status::text
  from docs d left join public.parties p on p.id=d.party_id
  left join lines l on l.document_id=d.id left join warehouses wh on wh.id=d.id
  left join public.warehouses w on w.id=wh.warehouse_id
  left join settlements s on s.invoice_document_id=d.id;
$function$;
