-- Restore branch-isolated invoice outstanding calculations in Production.
-- Use per-branch settlement pools and explicit permission checks. Read-only
-- function replacement; no financial data is changed.
begin;

CREATE OR REPLACE FUNCTION public.dashboard_invoice_outstanding(p_branch_id uuid, p_as_of_date date)
 RETURNS TABLE(invoice_id uuid, document_type text, party_id uuid, document_date date, due_date date, exchange_rate numeric, invoice_total numeric, remaining numeric, paid_amount numeric, returned_amount numeric, refunded_amount numeric, document_number text, currency_code text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['dashboard.view','sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','purchases.receive','accounting.view','reports.view','treasury.view','treasury.manage'], p_branch_id) then
    raise exception 'Invoice outstanding permission required' using errcode = '42501';
  end if;

  return query
  with docs as (
    select d.*
    from public.documents d
    where d.branch_id = p_branch_id
      and d.status = 'posted'
      and (
        (d.document_type='sales_invoice' and private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id))
        or
        (d.document_type='purchase_invoice' and private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id))
      )
      and (p_as_of_date is null or d.document_date <= p_as_of_date)
  ),
  line_totals as (
    select dl.document_id, coalesce(sum(dl.line_total), 0) as subtotal
    from public.document_lines dl
    join docs d on d.id = dl.document_id
    group by dl.document_id
  ),
  paid as (
    select d.id as invoice_document_id, private.invoice_paid_amount(d.id) as paid_amount
    from docs d
  ),
  returned as (
    select d.id as agg_invoice_id, private.invoice_returned_amount(d.id) as returned_amount
    from docs d
  ),
  returned_totals as (
    select r.agg_invoice_id, coalesce(sum(r.returned_amount), 0) as returned_amount
    from returned r group by r.agg_invoice_id
  ),
  refunded as (
    select d.id as agg_invoice_id, private.invoice_refunded_amount(d.id) as refunded_amount
    from docs d
  ),
  refunded_totals as (
    select r.agg_invoice_id, coalesce(sum(r.refunded_amount), 0) as refunded_amount
    from refunded r group by r.agg_invoice_id
  ),
  base_calc as (
    select d.id, d.branch_id, d.document_type, d.party_id, d.document_date, d.due_date,
           coalesce(nullif(d.exchange_rate, 0), 1) as rate,
           greatest(coalesce(lt.subtotal, 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0) as net_ccy,
           coalesce(p.paid_amount, 0) as voucher_paid_ccy,
           coalesce(rt.returned_amount, 0) as returned_ccy,
           coalesce(rf.refunded_amount, 0) as refunded_ccy,
           d.document_number, d.currency_code
    from docs d
    left join line_totals lt on lt.document_id = d.id
    left join paid p on p.invoice_document_id = d.id
    left join returned_totals rt on rt.agg_invoice_id = d.id
    left join refunded_totals rf on rf.agg_invoice_id = d.id
  ),
  with_before_manual as (
    select *,
           greatest(net_ccy - voucher_paid_ccy - returned_ccy + refunded_ccy, 0) as rem_before_ccy,
           greatest(net_ccy - voucher_paid_ccy - returned_ccy + refunded_ccy, 0)
             * coalesce(nullif(rate, 0), 1) as rem_before_base
    from base_calc
  ),
  manual_pool_keys as (
    select distinct d.branch_id, d.party_id,
      case when d.document_type='sales_invoice' then '1200' else '2100' end as account_code
    from base_calc d
  ),
  manual_pools as (
    select k.branch_id, k.party_id, k.account_code,
      private.invoice_manual_settlement_pool(k.branch_id,k.party_id,k.account_code) as pool_base
    from manual_pool_keys k
  ),
  fifo as (
    select b.*,
           coalesce(m.pool_base, 0) as pool_base,
           coalesce(sum(b.rem_before_base) over (
             partition by b.branch_id, b.party_id, b.document_type
             order by b.document_date asc, b.id asc
             rows between unbounded preceding and 1 preceding), 0) as cum_before_base
    from with_before_manual b
    left join manual_pools m
      on m.branch_id = b.branch_id
     and m.party_id = b.party_id
     and m.account_code = case when b.document_type = 'sales_invoice' then '1200' else '2100' end
  ),
  allocated as (
    select *,
           least(greatest(pool_base - cum_before_base, 0), rem_before_base) as manual_alloc_base
    from fifo
  )
  select
    a.id,
    a.document_type,
    a.party_id,
    a.document_date,
    a.due_date,
    a.rate,
    a.net_ccy,
    greatest(a.net_ccy - a.voucher_paid_ccy - a.manual_alloc_base / a.rate - a.returned_ccy + a.refunded_ccy, 0),
    a.voucher_paid_ccy + a.manual_alloc_base / a.rate,
    a.returned_ccy,
    a.refunded_ccy,
    a.document_number,
    a.currency_code::text
  from allocated a
  order by a.document_date desc;
end;
$function$
;

revoke all on function public.dashboard_invoice_outstanding(uuid,date) from service_role;

commit;
