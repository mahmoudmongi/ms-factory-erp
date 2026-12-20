-- Page totals accompany the purchase register rows.
create or replace function public.purchase_invoice_register_display(p_branch_id uuid,p_ids uuid[])
returns table(document_id uuid,invoice_total numeric,additional_cost numeric,outstanding numeric,payment_status text,page_summary jsonb)
language sql stable security invoker set search_path = ''
as $$
  with display as materialized (select * from public.purchase_invoice_display(p_branch_id,p_ids,false)),
  settlements as materialized (
    select * from public.invoice_settlement_for_branch(p_branch_id,p_invoice_ids=>p_ids,p_open_only=>false,p_limit=>null,p_offset=>0)
  ), summary as (
    select count(distinct d.currency_code) as currency_count,min(d.currency_code) as currency,
      coalesce(sum(v.invoice_total),0) as total,
      coalesce(sum(s.paid_amount) filter(where d.status='posted'),0) as paid,
      coalesce(sum(s.returned_amount) filter(where d.status='posted'),0) as returned,
      coalesce(sum(v.outstanding) filter(where d.status='posted'),0) as outstanding
    from display v join public.documents d on d.id=v.document_id
    left join settlements s on s.invoice_document_id=v.document_id
  )
  select v.document_id,v.invoice_total,v.additional_cost,v.outstanding,v.payment_status,
    jsonb_build_object('currency_count',s.currency_count,'currency',s.currency,'total',s.total,
      'paid',s.paid,'returned',s.returned,'outstanding',s.outstanding,'line_summary',
      jsonb_build_object('received',l.received,'accepted',l.accepted,'rejected',l.rejected,'discount',l.discount,'total',l.total))
  from display v cross join summary s left join lateral (
    select coalesce(sum(coalesce(d.received_quantity,d.quantity)),0) as received,
      coalesce(sum(coalesce(d.accepted_quantity,d.quantity)),0) as accepted,coalesce(sum(d.rejected_quantity),0) as rejected,
      coalesce(sum(d.discount_amount),0) as discount,coalesce(sum(d.line_total),0) as total
    from public.document_lines d where d.document_id=v.document_id
  ) l on true;
$$;
