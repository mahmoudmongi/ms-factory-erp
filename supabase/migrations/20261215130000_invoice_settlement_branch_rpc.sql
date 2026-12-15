-- invoice_settlement_for_branch: branch-scoped twin of invoice_settlement_status.
-- The view computes FIFO/manual-pool allocations over ALL posted invoices and
-- only filters by branch/permission at the end, so every treasury/dashboard/
-- register read pays for global history. This RPC filters all_docs by branch
-- (and optionally party) INSIDE the CTE chain; when specific invoice ids are
-- requested it still includes those parties' full branch sets so the FIFO
-- cumulative allocation stays identical to the view. Amount formulas,
-- manual-pool anti-joins and the per-type permission filter are unchanged.
-- Parity is asserted in tests/db/settlement-rpc.test.mjs.

create or replace function public.invoice_settlement_for_branch(
  p_branch_id uuid,
  p_party_id uuid default null,
  p_invoice_ids uuid[] default null,
  p_open_only boolean default false,
  p_limit integer default null,
  p_offset integer default 0
)
returns table(
  invoice_document_id uuid,
  organization_id uuid,
  branch_id uuid,
  document_type text,
  party_id uuid,
  currency_code text,
  document_date date,
  due_date date,
  invoice_total numeric(20,4),
  paid_amount numeric(20,4),
  returned_amount numeric(20,4),
  outstanding_amount numeric(20,4),
  payment_status text,
  journal_settled_amount numeric(20,4)
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','treasury.view','treasury.manage','dashboard.view','reports.view','accounting.view'], p_branch_id) then
    raise exception 'Invoice settlement permission required' using errcode = '42501';
  end if;

  return query
  with scoped_parties as (
    select distinct d0.party_id as party_id
    from public.documents d0
    where p_invoice_ids is not null
      and d0.id = any (p_invoice_ids)
      and d0.branch_id = p_branch_id
      and d0.party_id is not null
  ),
  all_docs as (
    select d.*
    from public.documents d
    where d.status = 'posted'
      and d.document_type in ('sales_invoice', 'purchase_invoice')
      and d.branch_id = p_branch_id
      and (p_party_id is null or d.party_id = p_party_id)
      and (p_invoice_ids is null or d.party_id in (select sp.party_id from scoped_parties sp))
  ),
  line_totals as (
    select dl.document_id, coalesce(sum(dl.line_total), 0) as subtotal
    from public.document_lines dl
    join all_docs d on d.id = dl.document_id
    group by dl.document_id
  ),
  voucher_paid as (
    select a.invoice_document_id, coalesce(sum(a.allocated_amount), 0) as paid_amount
    from public.cash_document_allocations a
    join public.cash_documents cd
      on cd.id = a.cash_document_id and cd.status = 'posted'
    join all_docs d on d.id = a.invoice_document_id
    where (d.document_type = 'sales_invoice' and cd.document_type = 'receipt')
       or (d.document_type = 'purchase_invoice' and cd.document_type = 'payment')
    group by a.invoice_document_id
  ),
  returned_agg as (
    select r.sales_invoice_document_id as agg_invoice_id,
           coalesce(sum(r.total_amount), 0) as returned_amount
    from public.sales_returns r
    join all_docs d on d.id = r.sales_invoice_document_id
    where r.status = 'posted'
    group by r.sales_invoice_document_id
    union all
    select r.purchase_invoice_document_id,
           coalesce(sum(r.total_amount), 0)
    from public.purchase_returns r
    join all_docs d on d.id = r.purchase_invoice_document_id
    where r.status = 'posted'
    group by r.purchase_invoice_document_id
  ),
  returned_totals as (
    select agg_invoice_id, coalesce(sum(returned_amount), 0) as returned_amount
    from returned_agg group by agg_invoice_id
  ),
  refunded_agg as (
    select r.sales_invoice_document_id as agg_invoice_id,
           coalesce(sum(a.allocated_amount), 0) as refunded_amount
    from public.cash_document_return_allocations a
    join public.cash_documents cd
      on cd.id = a.cash_document_id and cd.status = 'posted' and cd.document_type = 'customer_refund'
    join public.sales_returns r on r.id = a.sales_return_id and r.status = 'posted'
    join all_docs d on d.id = r.sales_invoice_document_id
    group by r.sales_invoice_document_id
    union all
    select r.purchase_invoice_document_id,
           coalesce(sum(a.allocated_amount), 0)
    from public.cash_document_return_allocations a
    join public.cash_documents cd
      on cd.id = a.cash_document_id and cd.status = 'posted' and cd.document_type = 'supplier_refund'
    join public.purchase_returns r on r.id = a.purchase_return_id and r.status = 'posted'
    join all_docs d on d.id = r.purchase_invoice_document_id
    group by r.purchase_invoice_document_id
  ),
  refunded_totals as (
    select agg_invoice_id, coalesce(sum(refunded_amount), 0) as refunded_amount
    from refunded_agg group by agg_invoice_id
  ),
  base_calc as (
    select d.id, d.organization_id, d.branch_id, d.document_type, d.party_id,
           d.currency_code, d.document_date, d.due_date,
           coalesce(nullif(d.exchange_rate, 0), 1) as rate,
           greatest(coalesce(lt.subtotal, 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0) as net_ccy,
           coalesce(vp.paid_amount, 0) as voucher_paid_ccy,
           coalesce(rt.returned_amount, 0) as returned_ccy,
           coalesce(rf.refunded_amount, 0) as refunded_ccy
    from all_docs d
    left join line_totals lt on lt.document_id = d.id
    left join voucher_paid vp on vp.invoice_document_id = d.id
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
  manual_pools as (
    select jl.party_id, jl.account_code,
           greatest(case jl.account_code
             when '1200' then sum(coalesce(jl.credit, 0) - coalesce(jl.debit, 0))
             when '2100' then sum(coalesce(jl.debit, 0) - coalesce(jl.credit, 0))
             else 0 end, 0) as pool_base
    from public.journal_lines jl
    join public.journals j
      on j.id = jl.journal_id and j.status = 'posted'
    where jl.account_code in ('1200', '2100')
      and jl.party_id is not null
      and j.organization_id in (select distinct org.organization_id from all_docs org)
      and not exists (select 1 from public.sales_invoices si where si.journal_id = j.id)
      and not exists (select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
      and not exists (select 1 from public.cash_documents cd where cd.journal_id = j.id and cd.organization_id = j.organization_id)
      and not exists (select 1 from public.sales_returns sr where sr.journal_id = j.id and sr.organization_id = j.organization_id)
      and not exists (select 1 from public.purchase_returns pr where pr.journal_id = j.id and pr.organization_id = j.organization_id)
    group by jl.party_id, jl.account_code
  ),
  fifo as (
    select b.*,
           coalesce(m.pool_base, 0) as pool_base,
           coalesce(sum(b.rem_before_base) over (
             partition by b.party_id, b.document_type
             order by b.document_date asc, b.id asc
             rows between unbounded preceding and 1 preceding), 0) as cum_before_base
    from with_before_manual b
    left join manual_pools m
      on m.party_id = b.party_id
     and m.account_code = case when b.document_type = 'sales_invoice' then '1200' else '2100' end
  ),
  allocated as (
    select *,
           least(greatest(pool_base - cum_before_base, 0), rem_before_base) as manual_alloc_base
    from fifo
  ),
  settled as (
    select
      a.id as invoice_document_id,
      a.organization_id,
      a.branch_id,
      a.document_type::text,
      a.party_id,
      a.currency_code::text,
      a.document_date,
      a.due_date,
      a.net_ccy::numeric(20,4) as invoice_total,
      least(
        a.voucher_paid_ccy + a.manual_alloc_base / a.rate,
        greatest(a.net_ccy - a.returned_ccy + a.refunded_ccy, 0)
      )::numeric(20,4) as paid_amount,
      least(a.returned_ccy, a.net_ccy)::numeric(20,4) as returned_amount,
      greatest(
        a.net_ccy
        - (a.voucher_paid_ccy + a.manual_alloc_base / a.rate)
        - a.returned_ccy
        + a.refunded_ccy,
        0
      )::numeric(20,4) as outstanding_amount,
      case
        when a.net_ccy <= ((a.voucher_paid_ccy + a.manual_alloc_base / a.rate) + a.returned_ccy - a.refunded_ccy + 0.005) then 'settled'
        when (a.voucher_paid_ccy + a.manual_alloc_base / a.rate) > 0 or a.returned_ccy > 0 then 'partial'
        else 'unpaid'
      end as payment_status,
      (a.manual_alloc_base / a.rate)::numeric(20,4) as journal_settled_amount
    from allocated a
    where (
        a.document_type = 'sales_invoice'
          and exists (
            select 1 from public.sales_invoices si
            where si.document_id = a.id and si.journal_id is not null
          )
          and private.has_any_permission(array['sales.view','sales.create','sales.post'], a.branch_id)
        or a.document_type = 'purchase_invoice'
          and exists (
            select 1 from public.purchase_invoices pi
            where pi.document_id = a.id and pi.journal_id is not null
          )
          and private.has_any_permission(array['purchases.view','purchases.create','purchases.post'], a.branch_id)
      )
  )
  select s.*
  from settled s
  where (p_invoice_ids is null or s.invoice_document_id = any (p_invoice_ids))
    and (coalesce(p_open_only, false) = false
         or s.outstanding_amount > 0.005
         or s.returned_amount > 0.005)
  order by s.document_date desc, s.invoice_document_id asc
  offset coalesce(p_offset, 0)
  limit p_limit;
end;
$function$;

revoke all on function public.invoice_settlement_for_branch(uuid,uuid,uuid[],boolean,integer,integer) from public, anon;
grant execute on function public.invoice_settlement_for_branch(uuid,uuid,uuid[],boolean,integer,integer) to authenticated;
