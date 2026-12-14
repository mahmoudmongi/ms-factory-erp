-- Manual-journal FIFO settlement of open invoices (user decision
-- 2026-12-14, Saad El-Gendy example: invoice 60 shows 8,380 outstanding
-- while three posted Manager journals credited to the same party on 1200
-- total exactly 8,380, so the ledger balance is already zero).
--
-- Rule: the net unlinked manual-journal amount attributed to a party on
-- its control account (1200 credits net of debits for sales, 2100 debits
-- net of credits for purchases — the same lines party_balances already
-- counts) is applied to that party's open invoices OLDEST FIRST
-- (document_date, then id), in base currency. The pool is clamped at
-- zero: a party whose manual lines net negative (e.g. an 8,080 credit
-- balance with no open invoices) never re-opens a settled invoice.
-- Journals themselves are NOT modified, reversed or allocated in the
-- data; this is a computed settlement layer shared by
-- dashboard_invoice_outstanding and invoice_settlement_status so the
-- dashboard, registers and treasury picker agree. After this change,
-- total open invoices reconcile to the party_balances cards
-- (receivables 48,285.00 on QA at application time; payables differ by
-- the 8,080.00 manual credit balance that has no open invoices).
-- Supersedes the outstanding definitions of
-- 20261214120000_unify_invoice_outstanding_refund_direction.sql.

-- ---------------------------------------------------------------------------
-- dashboard_invoice_outstanding: unified remaining (20261214120000) minus
-- the party manual-journal FIFO allocation.
-- ---------------------------------------------------------------------------
create or replace function public.dashboard_invoice_outstanding(
  p_branch_id uuid,
  p_as_of_date date
)
returns table(
  invoice_id uuid,
  document_type text,
  party_id uuid,
  document_date date,
  due_date date,
  exchange_rate numeric,
  invoice_total numeric,
  remaining numeric,
  paid_amount numeric,
  returned_amount numeric,
  refunded_amount numeric,
  document_number text,
  currency_code text
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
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
      and d.document_type in ('sales_invoice', 'purchase_invoice')
      and (p_as_of_date is null or d.document_date <= p_as_of_date)
  ),
  line_totals as (
    select dl.document_id, coalesce(sum(dl.line_total), 0) as subtotal
    from public.document_lines dl
    join docs d on d.id = dl.document_id
    group by dl.document_id
  ),
  paid as (
    select a.invoice_document_id, coalesce(sum(a.allocated_amount), 0) as paid_amount
    from public.cash_document_allocations a
    join public.cash_documents cd
      on cd.id = a.cash_document_id and cd.status = 'posted'
    join docs d on d.id = a.invoice_document_id
    where (d.document_type = 'sales_invoice' and cd.document_type = 'receipt')
       or (d.document_type = 'purchase_invoice' and cd.document_type = 'payment')
    group by a.invoice_document_id
  ),
  returned as (
    select r.sales_invoice_document_id as agg_invoice_id,
           coalesce(sum(r.total_amount), 0) as returned_amount
    from public.sales_returns r
    join docs d on d.id = r.sales_invoice_document_id
    where r.status = 'posted'
    group by r.sales_invoice_document_id
    union all
    select r.purchase_invoice_document_id,
           coalesce(sum(r.total_amount), 0)
    from public.purchase_returns r
    join docs d on d.id = r.purchase_invoice_document_id
    where r.status = 'posted'
    group by r.purchase_invoice_document_id
  ),
  returned_totals as (
    select r.agg_invoice_id, coalesce(sum(r.returned_amount), 0) as returned_amount
    from returned r group by r.agg_invoice_id
  ),
  refunded as (
    select r.sales_invoice_document_id as agg_invoice_id,
           coalesce(sum(a.allocated_amount), 0) as refunded_amount
    from public.cash_document_return_allocations a
    join public.cash_documents cd
      on cd.id = a.cash_document_id and cd.status = 'posted' and cd.document_type = 'customer_refund'
    join public.sales_returns r on r.id = a.sales_return_id and r.status = 'posted'
    join docs d on d.id = r.sales_invoice_document_id
    group by r.sales_invoice_document_id
    union all
    select r.purchase_invoice_document_id,
           coalesce(sum(a.allocated_amount), 0)
    from public.cash_document_return_allocations a
    join public.cash_documents cd
      on cd.id = a.cash_document_id and cd.status = 'posted' and cd.document_type = 'supplier_refund'
    join public.purchase_returns r on r.id = a.purchase_return_id and r.status = 'posted'
    join docs d on d.id = r.purchase_invoice_document_id
    group by r.purchase_invoice_document_id
  ),
  refunded_totals as (
    select r.agg_invoice_id, coalesce(sum(r.refunded_amount), 0) as refunded_amount
    from refunded r group by r.agg_invoice_id
  ),
  base_calc as (
    select d.id, d.document_type, d.party_id, d.document_date, d.due_date,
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
  manual_pools as (
    select jl.party_id, jl.account_code,
           greatest(case jl.account_code
             when '1200' then sum(coalesce(jl.credit, 0) - coalesce(jl.debit, 0))
             when '2100' then sum(coalesce(jl.debit, 0) - coalesce(jl.credit, 0))
             else 0 end, 0) as pool_base
    from public.journal_lines jl
    join public.journals j
      on j.id = jl.journal_id
     and j.status = 'posted'
     and (p_as_of_date is null or j.journal_date <= p_as_of_date)
    where jl.account_code in ('1200', '2100')
      and jl.party_id is not null
      and j.organization_id in (select distinct org.organization_id from docs org)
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
$function$;

revoke all on function public.dashboard_invoice_outstanding(uuid,date) from public, anon;
grant execute on function public.dashboard_invoice_outstanding(uuid,date) to authenticated;

comment on function public.dashboard_invoice_outstanding(uuid,date) is
'Per-invoice net total (sum(line_total) - header_discount + tax_amount) and outstanding remaining: posted allocations of the matching cash type, posted returns only, plus posted return refunds tied to posted returns, minus the party manual-journal FIFO allocation (net unlinked 1200/2100 party lines applied oldest-first, clamped >= 0). Unified definition shared with invoice_settlement_status (20261214131000).';

-- ---------------------------------------------------------------------------
-- invoice_settlement_status: same unified remaining as the dashboard
-- function, including the manual-journal FIFO allocation. Existing
-- columns keep their names/types/order; journal_settled_amount is
-- appended (the FIFO-allocated portion in invoice currency, already
-- included in paid_amount) so the treasury picker can net it out of
-- the voucher-available amount. The journal-linked visibility guard
-- and permission filter are kept on the final select; the FIFO itself
-- runs over all posted invoices so allocations match the dashboard.
-- ---------------------------------------------------------------------------
create or replace view public.invoice_settlement_status as
with all_docs as (
  select d.*
  from public.documents d
  where d.status = 'posted'
    and d.document_type in ('sales_invoice', 'purchase_invoice')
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
)
select
  a.id as invoice_document_id,
  a.organization_id,
  a.branch_id,
  a.document_type,
  a.party_id,
  a.currency_code,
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
  );

grant select on public.invoice_settlement_status to authenticated;
