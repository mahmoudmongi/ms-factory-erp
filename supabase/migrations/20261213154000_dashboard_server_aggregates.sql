-- Dashboard server aggregates (performance phase 4).
-- The dashboard (and every screen using fetchPartyBalancesMap) used to
-- download raw journal lines, document lines, allocations, returns and
-- cash documents for the whole branch/organization and re-aggregate them
-- in the browser. These read-only functions move that aggregation into
-- PostgreSQL; the client receives only the totals/rows it displays.
-- Semantics are copied exactly from the client code they replace:
--   * party_balances                  - src/lib/partyBalances.ts
--   * dashboard_journal_account_totals- DashboardPage profit/cash block
--   * dashboard_cash_monthly          - DashboardPage cash-history block
--   * dashboard_invoice_outstanding   - DashboardPage AR/AP + due alerts
--   * dashboard_finance_summary       - DashboardPage finance totals,
--                                       monthly comparison, top lists
--   * dashboard_production_summary    - analytics production outputs
--   * dashboard_stock_movement_summary- analytics movements by warehouse
-- All functions are security invoker, require an authenticated user with a
-- relevant branch/org permission, and are granted to authenticated only.

-- ---------------------------------------------------------------------------
-- Party balances: signed sum of ALL posted movements of each party across
-- the organization (debit positive). Posted invoices count net of the
-- header discount at their exchange rate; posted cash documents and
-- returns count at their exchange rate; manual journal lines on the
-- 1200/2100 control accounts count debit-minus-credit unless the journal
-- is already linked to a source document (no double counting).
-- ---------------------------------------------------------------------------
create or replace function public.party_balances(
  p_organization_id uuid,
  p_as_of_date date
)
returns table(
  party_id uuid,
  balance numeric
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
  if p_organization_id is null then
    raise exception 'A valid organization is required' using errcode = '22023';
  end if;
  if not private.has_org_permission(
       array['dashboard.view','sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','purchases.receive','accounting.view','treasury.view','treasury.manage','reports.view','settings.view','settings.manage','parties.view','parties.manage'],
       p_organization_id) then
    raise exception 'Party balance permission required' using errcode = '42501';
  end if;

  return query
  with movements as (
    select d.party_id as mv_party_id,
           case d.document_type
             when 'sales_invoice' then 1
             when 'sales' then 1
             when 'purchase_invoice' then -1
             when 'purchase' then -1
             else 0
           end
           * greatest(coalesce((
               select sum(dl.line_total) from public.document_lines dl
               where dl.document_id = d.id
             ), 0) - coalesce(d.header_discount_amount, 0), 0)
           * (case when d.exchange_rate is null or d.exchange_rate <= 0
                   then 1 else d.exchange_rate end) as mv_amount
    from public.documents d
    where d.organization_id = p_organization_id
      and d.status = 'posted'
      and d.party_id is not null
      and (p_as_of_date is null or d.document_date <= p_as_of_date)
    union all
    select c.party_id,
           case c.document_type
             when 'payment' then 1
             when 'customer_refund' then 1
             when 'receipt' then -1
             when 'supplier_refund' then -1
             else 0
           end
           * coalesce(c.amount, 0)
           * (case when c.exchange_rate is null or c.exchange_rate <= 0
                   then 1 else c.exchange_rate end)
    from public.cash_documents c
    where c.organization_id = p_organization_id
      and c.status = 'posted'
      and c.party_id is not null
      and (p_as_of_date is null or c.document_date <= p_as_of_date)
    union all
    select r.party_id,
           -coalesce(r.total_amount, 0)
           * (case when r.exchange_rate is null or r.exchange_rate <= 0
                   then 1 else r.exchange_rate end)
    from public.sales_returns r
    where r.organization_id = p_organization_id
      and r.status = 'posted'
      and r.party_id is not null
      and (p_as_of_date is null or r.return_date <= p_as_of_date)
    union all
    select r.party_id,
           coalesce(r.total_amount, 0)
           * (case when r.exchange_rate is null or r.exchange_rate <= 0
                   then 1 else r.exchange_rate end)
    from public.purchase_returns r
    where r.organization_id = p_organization_id
      and r.status = 'posted'
      and r.party_id is not null
      and (p_as_of_date is null or r.return_date <= p_as_of_date)
    union all
    select jl.party_id, coalesce(jl.debit, 0) - coalesce(jl.credit, 0)
    from public.journal_lines jl
    join public.journals j
      on j.id = jl.journal_id
     and j.organization_id = p_organization_id
     and j.status = 'posted'
     and (p_as_of_date is null or j.journal_date <= p_as_of_date)
    where jl.account_code in ('1200', '2100')
      and jl.party_id is not null
      and not exists (
        select 1 from public.sales_invoices si where si.journal_id = j.id)
      and not exists (
        select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
      and not exists (
        select 1 from public.cash_documents cd
        where cd.journal_id = j.id and cd.organization_id = p_organization_id)
      and not exists (
        select 1 from public.sales_returns sr
        where sr.journal_id = j.id and sr.organization_id = p_organization_id)
      and not exists (
        select 1 from public.purchase_returns pr
        where pr.journal_id = j.id and pr.organization_id = p_organization_id)
  )
  select m.mv_party_id, coalesce(sum(m.mv_amount), 0)
  from movements m
  where m.mv_party_id is not null
  group by m.mv_party_id;
end;
$function$;

revoke all on function public.party_balances(uuid,date) from public, anon;
grant execute on function public.party_balances(uuid,date) to authenticated;

comment on function public.party_balances(uuid,date) is
'Unified party balances (debit positive) across the organization up to an optional as-of date: posted invoices net of header discount, posted cash documents, posted returns, and manual 1200/2100 journal lines not linked to a source document. Server-side replacement for the full-history client aggregation in lib/partyBalances.';

-- ---------------------------------------------------------------------------
-- Journal account totals for the dashboard profit/cash snapshot: per
-- account posted debit/credit sums inside an optional date range. The
-- client derives revenue (credit-debit), costs and expenses (debit-credit)
-- by account_type and cash in/out for treasury GL accounts from these rows.
-- Closing journals are included, exactly as the previous client query did.
-- ---------------------------------------------------------------------------
create or replace function public.dashboard_journal_account_totals(
  p_branch_id uuid,
  p_from_date date,
  p_to_date date
)
returns table(
  account_id uuid,
  account_code text,
  account_name_ar text,
  account_name_en text,
  account_type text,
  period_debit numeric,
  period_credit numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  v_organization_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null or (p_from_date is not null and p_to_date is not null and p_to_date < p_from_date) then
    raise exception 'A valid branch and date range are required' using errcode = '22023';
  end if;
  select b.organization_id into v_organization_id
  from public.branches b
  where b.id = p_branch_id;
  if v_organization_id is null then
    raise exception 'Branch not found' using errcode = 'P0002';
  end if;
  if not private.has_any_permission(array['dashboard.view','accounting.view','reports.view'], p_branch_id) then
    raise exception 'Journal summary permission required' using errcode = '42501';
  end if;

  return query
  select
    a.id,
    a.account_code,
    a.name_ar,
    a.name_en,
    a.account_type,
    coalesce(sum(jl.debit), 0),
    coalesce(sum(jl.credit), 0)
  from public.chart_of_accounts a
  join public.journal_lines jl on jl.account_id = a.id
  join public.journals j
    on j.id = jl.journal_id
   and j.branch_id = p_branch_id
   and j.status = 'posted'
   and (p_from_date is null or j.journal_date >= p_from_date)
   and (p_to_date is null or j.journal_date <= p_to_date)
  where a.organization_id = v_organization_id
  group by a.id, a.account_code, a.name_ar, a.name_en, a.account_type
  order by a.account_code;
end;
$function$;

revoke all on function public.dashboard_journal_account_totals(uuid,date,date) from public, anon;
grant execute on function public.dashboard_journal_account_totals(uuid,date,date) to authenticated;

comment on function public.dashboard_journal_account_totals(uuid,date,date) is
'Per-account posted debit/credit totals for a branch inside an optional date range (closing journals included, as the dashboard client query did); replaces downloading every journal line for the profit/cash snapshot.';

-- ---------------------------------------------------------------------------
-- Monthly cash/bank net movement for the dashboard cash chart: per month
-- (YYYY-MM) the net debit-minus-credit of the cash-box GL accounts and of
-- the bank GL accounts from posted journals up to an as-of date. An account
-- listed in both arrays counts as cash, matching the client classification.
-- ---------------------------------------------------------------------------
create or replace function public.dashboard_cash_monthly(
  p_branch_id uuid,
  p_to_date date,
  p_cash_account_ids uuid[],
  p_bank_account_ids uuid[]
)
returns table(
  month_key text,
  cash_net numeric,
  bank_net numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  v_cash_ids uuid[] := coalesce(p_cash_account_ids, array[]::uuid[]);
  v_bank_ids uuid[] := coalesce(p_bank_account_ids, array[]::uuid[]);
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null or p_to_date is null then
    raise exception 'A valid branch and as-of date are required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.branches b where b.id = p_branch_id) then
    raise exception 'Branch not found' using errcode = 'P0002';
  end if;
  if not private.has_any_permission(array['dashboard.view','accounting.view','reports.view','treasury.manage'], p_branch_id) then
    raise exception 'Cash history permission required' using errcode = '42501';
  end if;

  return query
  select
    to_char(j.journal_date, 'YYYY-MM') as agg_month,
    coalesce(sum(case when jl.account_id = any(v_cash_ids)
                      then jl.debit - jl.credit else 0 end), 0),
    coalesce(sum(case when jl.account_id = any(v_bank_ids)
                       and not (jl.account_id = any(v_cash_ids))
                      then jl.debit - jl.credit else 0 end), 0)
  from public.journal_lines jl
  join public.journals j
    on j.id = jl.journal_id
   and j.branch_id = p_branch_id
   and j.status = 'posted'
   and j.journal_date <= p_to_date
  where jl.account_id = any(v_cash_ids) or jl.account_id = any(v_bank_ids)
  group by to_char(j.journal_date, 'YYYY-MM')
  order by agg_month;
end;
$function$;

revoke all on function public.dashboard_cash_monthly(uuid,date,uuid[],uuid[]) from public, anon;
grant execute on function public.dashboard_cash_monthly(uuid,date,uuid[],uuid[]) to authenticated;

comment on function public.dashboard_cash_monthly(uuid,date,uuid[],uuid[]) is
'Monthly net movement (debit-credit) of cash-box and bank GL accounts from posted branch journals up to an as-of date; replaces downloading cash journal lines for the dashboard cash chart. Note: the previous client regex never matched a month key, so this also restores the monthly series.';

-- ---------------------------------------------------------------------------
-- Per-invoice outstanding amounts for the dashboard AR/AP snapshot and
-- due-date alerts. Remaining = max(net invoice total - posted allocations
-- - returns + posted return refunds, 0), the same formula the client used
-- (returns counted regardless of return status, allocations only when the
-- cash document is posted).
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
    group by a.invoice_document_id
  ),
  returned as (
    select r.sales_invoice_document_id as agg_invoice_id,
           coalesce(sum(r.total_amount), 0) as returned_amount
    from public.sales_returns r
    join docs d on d.id = r.sales_invoice_document_id
    group by r.sales_invoice_document_id
    union all
    select r.purchase_invoice_document_id,
           coalesce(sum(r.total_amount), 0)
    from public.purchase_returns r
    join docs d on d.id = r.purchase_invoice_document_id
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
      on cd.id = a.cash_document_id and cd.status = 'posted'
    join public.sales_returns r on r.id = a.sales_return_id
    join docs d on d.id = r.sales_invoice_document_id
    group by r.sales_invoice_document_id
    union all
    select r.purchase_invoice_document_id,
           coalesce(sum(a.allocated_amount), 0)
    from public.cash_document_return_allocations a
    join public.cash_documents cd
      on cd.id = a.cash_document_id and cd.status = 'posted'
    join public.purchase_returns r on r.id = a.purchase_return_id
    join docs d on d.id = r.purchase_invoice_document_id
    group by r.purchase_invoice_document_id
  ),
  refunded_totals as (
    select r.agg_invoice_id, coalesce(sum(r.refunded_amount), 0) as refunded_amount
    from refunded r group by r.agg_invoice_id
  )
  select
    d.id,
    d.document_type,
    d.party_id,
    d.document_date,
    d.due_date,
    coalesce(nullif(d.exchange_rate, 0), 1),
    greatest(coalesce(lt.subtotal, 0) - coalesce(d.header_discount_amount, 0), 0),
    greatest(
      greatest(coalesce(lt.subtotal, 0) - coalesce(d.header_discount_amount, 0), 0)
      - coalesce(p.paid_amount, 0)
      - coalesce(rt.returned_amount, 0)
      + coalesce(rf.refunded_amount, 0),
      0),
    coalesce(p.paid_amount, 0),
    coalesce(rt.returned_amount, 0),
    coalesce(rf.refunded_amount, 0),
    d.document_number,
    d.currency_code::text
  from docs d
  left join line_totals lt on lt.document_id = d.id
  left join paid p on p.invoice_document_id = d.id
  left join returned_totals rt on rt.agg_invoice_id = d.id
  left join refunded_totals rf on rf.agg_invoice_id = d.id
  order by d.document_date desc;
end;
$function$;

revoke all on function public.dashboard_invoice_outstanding(uuid,date) from public, anon;
grant execute on function public.dashboard_invoice_outstanding(uuid,date) to authenticated;

comment on function public.dashboard_invoice_outstanding(uuid,date) is
'Per-invoice net total and outstanding remaining (posted allocations, returns, posted return refunds) for posted sales/purchase invoices of a branch up to an as-of date; replaces the client-side document_lines/allocations/returns aggregation behind the dashboard AR/AP and due alerts.';

-- ---------------------------------------------------------------------------
-- Finance summary rows for the dashboard first phase and analytics top
-- lists. One row per aggregation grain, discriminated by row_kind:
--   currency    - net invoice totals per currency_code (doc currency),
--                 sales_returns/purchases_returns are posted return totals
--   month       - base-currency invoice totals per YYYY-MM of document_date,
--                 sales_returns/purchases_returns are posted return base
--                 totals per YYYY-MM of return_date
--   party       - top-customer base sales per party (header discount
--                 allocated across lines, as the client did), with names
--   product     - top-product base sales per product, with names
--   product_qty - sold quantity per product (sales invoices)
--   counts      - single row: invoice counts per document_type in period
-- ---------------------------------------------------------------------------
create or replace function public.dashboard_finance_summary(
  p_branch_id uuid,
  p_from_date date,
  p_to_date date
)
returns table(
  row_kind text,
  currency_code text,
  month_key text,
  ref_id uuid,
  ref_name_ar text,
  ref_name_en text,
  sales_amount numeric,
  purchase_amount numeric,
  sales_returns numeric,
  purchase_returns numeric,
  total_amount numeric,
  quantity numeric,
  sales_count bigint,
  purchase_count bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  v_organization_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null or (p_from_date is not null and p_to_date is not null and p_to_date < p_from_date) then
    raise exception 'A valid branch and date range are required' using errcode = '22023';
  end if;
  select b.organization_id into v_organization_id
  from public.branches b
  where b.id = p_branch_id;
  if v_organization_id is null then
    raise exception 'Branch not found' using errcode = 'P0002';
  end if;
  if not private.has_any_permission(array['dashboard.view','sales.view','purchases.view','accounting.view','reports.view'], p_branch_id) then
    raise exception 'Finance summary permission required' using errcode = '42501';
  end if;

  return query
  with docs as (
    select d.id, d.document_type, d.currency_code::text as currency_code, d.party_id,
           d.document_date, d.exchange_rate, d.header_discount_amount,
           greatest(coalesce((
             select sum(dl.line_total) from public.document_lines dl
             where dl.document_id = d.id
           ), 0) - coalesce(d.header_discount_amount, 0), 0) as net_total
    from public.documents d
    where d.branch_id = p_branch_id
      and d.status = 'posted'
      and d.document_type in ('sales_invoice', 'purchase_invoice')
      and (p_from_date is null or d.document_date >= p_from_date)
      and (p_to_date is null or d.document_date <= p_to_date)
  ),
  currency_rows as (
    select 'currency'::text as kind,
           cur,
           null::text as mk,
           null::uuid as ref,
           null::text as name_ar,
           null::text as name_en,
           coalesce(sum(sales_amt), 0) as sales_amt,
           coalesce(sum(purch_amt), 0) as purch_amt,
           coalesce(sum(sales_ret), 0) as sales_ret,
           coalesce(sum(purch_ret), 0) as purch_ret,
           0::numeric as total_amt,
           0::numeric as qty,
           0::bigint as sales_cnt,
           0::bigint as purch_cnt
    from (
      select d.currency_code as cur,
             coalesce(sum(case when d.document_type = 'sales_invoice' then d.net_total end), 0) as sales_amt,
             coalesce(sum(case when d.document_type = 'purchase_invoice' then d.net_total end), 0) as purch_amt,
             0::numeric as sales_ret,
             0::numeric as purch_ret
      from docs d
      group by d.currency_code
      union all
      select sr.currency_code::text,
             0::numeric, 0::numeric,
             coalesce(sum(sr.total_amount), 0),
             0::numeric
      from public.sales_returns sr
      where sr.branch_id = p_branch_id and sr.status = 'posted'
        and (p_from_date is null or sr.return_date >= p_from_date)
        and (p_to_date is null or sr.return_date <= p_to_date)
      group by sr.currency_code::text
      union all
      select pr.currency_code::text,
             0::numeric, 0::numeric,
             0::numeric,
             coalesce(sum(pr.total_amount), 0)
      from public.purchase_returns pr
      where pr.branch_id = p_branch_id and pr.status = 'posted'
        and (p_from_date is null or pr.return_date >= p_from_date)
        and (p_to_date is null or pr.return_date <= p_to_date)
      group by pr.currency_code::text
    ) u
    group by cur
  ),
  month_rows as (
    select 'month'::text as kind,
           null::text as cur,
           mk,
           null::uuid as ref,
           null::text as name_ar,
           null::text as name_en,
           coalesce(sum(sales_amt), 0) as sales_amt,
           coalesce(sum(purch_amt), 0) as purch_amt,
           coalesce(sum(sales_ret), 0) as sales_ret,
           coalesce(sum(purch_ret), 0) as purch_ret,
           0::numeric as total_amt,
           0::numeric as qty,
           0::bigint as sales_cnt,
           0::bigint as purch_cnt
    from (
      select to_char(d.document_date, 'YYYY-MM') as mk,
             coalesce(sum(case when d.document_type = 'sales_invoice'
                               then d.net_total * coalesce(nullif(d.exchange_rate, 0), 1) end), 0) as sales_amt,
             coalesce(sum(case when d.document_type = 'purchase_invoice'
                               then d.net_total * coalesce(nullif(d.exchange_rate, 0), 1) end), 0) as purch_amt,
             0::numeric as sales_ret,
             0::numeric as purch_ret
      from docs d
      group by to_char(d.document_date, 'YYYY-MM')
      union all
      select to_char(sr.return_date, 'YYYY-MM'),
             0::numeric, 0::numeric,
             coalesce(sum(sr.total_amount * coalesce(nullif(sr.exchange_rate, 0), 1)), 0),
             0::numeric
      from public.sales_returns sr
      where sr.branch_id = p_branch_id and sr.status = 'posted'
        and (p_from_date is null or sr.return_date >= p_from_date)
        and (p_to_date is null or sr.return_date <= p_to_date)
      group by to_char(sr.return_date, 'YYYY-MM')
      union all
      select to_char(pr.return_date, 'YYYY-MM'),
             0::numeric, 0::numeric,
             0::numeric,
             coalesce(sum(pr.total_amount * coalesce(nullif(pr.exchange_rate, 0), 1)), 0)
      from public.purchase_returns pr
      where pr.branch_id = p_branch_id and pr.status = 'posted'
        and (p_from_date is null or pr.return_date >= p_from_date)
        and (p_to_date is null or pr.return_date <= p_to_date)
      group by to_char(pr.return_date, 'YYYY-MM')
    ) u
    group by mk
  ),
  line_rows as (
    select d.id as doc_id,
           case when coalesce(line_sums.subtotal, 0) > 0
                then greatest(dl.line_total - coalesce(d.header_discount_amount, 0) * dl.line_total / line_sums.subtotal, 0)
                else dl.line_total end
           * coalesce(nullif(d.exchange_rate, 0), 1) as base_value,
           dl.product_id,
           dl.quantity,
           d.party_id
    from docs d
    join public.document_lines dl on dl.document_id = d.id
    left join (
      select dl2.document_id, sum(dl2.line_total) as subtotal
      from public.document_lines dl2
      join docs d2 on d2.id = dl2.document_id
      group by dl2.document_id
    ) line_sums on line_sums.document_id = d.id
    where d.document_type = 'sales_invoice'
  ),
  party_rows as (
    select 'party'::text,
           null::text,
           null::text,
           lr.party_id,
           p.name_ar,
           p.name_en,
           0::numeric,
           0::numeric,
           0::numeric,
           0::numeric,
           coalesce(sum(lr.base_value), 0),
           0::numeric,
           0::bigint,
           0::bigint
    from line_rows lr
    join public.parties p on p.id = lr.party_id
    where lr.party_id is not null
    group by lr.party_id, p.name_ar, p.name_en
  ),
  product_rows as (
    select 'product'::text,
           null::text,
           null::text,
           lr.product_id,
           p.name_ar,
           p.name_en,
           0::numeric,
           0::numeric,
           0::numeric,
           0::numeric,
           coalesce(sum(lr.base_value), 0),
           0::numeric,
           0::bigint,
           0::bigint
    from line_rows lr
    join public.products p on p.id = lr.product_id and p.organization_id = v_organization_id
    where lr.product_id is not null
    group by lr.product_id, p.name_ar, p.name_en
  ),
  product_qty_rows as (
    select 'product_qty'::text,
           null::text,
           null::text,
           lr.product_id,
           p.name_ar,
           p.name_en,
           0::numeric,
           0::numeric,
           0::numeric,
           0::numeric,
           0::numeric,
           coalesce(sum(lr.quantity), 0),
           0::bigint,
           0::bigint
    from line_rows lr
    join public.products p on p.id = lr.product_id and p.organization_id = v_organization_id
    where lr.product_id is not null
    group by lr.product_id, p.name_ar, p.name_en
  ),
  count_rows as (
    select 'counts'::text,
           null::text,
           null::text,
           null::uuid,
           null::text,
           null::text,
           0::numeric,
           0::numeric,
           0::numeric,
           0::numeric,
           0::numeric,
           0::numeric,
           coalesce(count(*) filter (where document_type = 'sales_invoice'), 0)::bigint,
           coalesce(count(*) filter (where document_type = 'purchase_invoice'), 0)::bigint
    from docs
  )
  select * from currency_rows
  union all select * from month_rows
  union all select * from party_rows
  union all select * from product_rows
  union all select * from product_qty_rows
  union all select * from count_rows;
end;
$function$;

revoke all on function public.dashboard_finance_summary(uuid,date,date) from public, anon;
grant execute on function public.dashboard_finance_summary(uuid,date,date) to authenticated;

comment on function public.dashboard_finance_summary(uuid,date,date) is
'Dashboard finance summary rows (currency totals, monthly base totals, top party/product sales and invoice counts, all net of posted returns) aggregated in PostgreSQL; replaces downloading every finance document line for the dashboard first phase and analytics top lists.';

-- ---------------------------------------------------------------------------
-- Production outputs for the analytics center: planned quantities from
-- orders/jobs created inside the period and accepted quantities from
-- receipts inside the period (receipts of orders of this branch), for
-- in-house production and subcontracting separately. One row per kind.
-- ---------------------------------------------------------------------------
create or replace function public.dashboard_production_summary(
  p_branch_id uuid,
  p_from_date date,
  p_to_date date
)
returns table(
  row_kind text,
  planned_quantity numeric,
  accepted_quantity numeric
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
  if p_branch_id is null or (p_from_date is not null and p_to_date is not null and p_to_date < p_from_date) then
    raise exception 'A valid branch and date range are required' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['dashboard.view','production.manage','subcontracting.manage','reports.view'], p_branch_id) then
    raise exception 'Production summary permission required' using errcode = '42501';
  end if;

  return query
  select 'production'::text,
         coalesce((select sum(o.planned_quantity) from public.production_orders o
                   where o.branch_id = p_branch_id
                     and (p_from_date is null or o.created_at::date >= p_from_date)
                     and (p_to_date is null or o.created_at::date <= p_to_date)), 0),
         coalesce((select sum(r.accepted_quantity)
                   from public.production_receipts r
                   join public.production_orders o on o.id = r.production_order_id
                   where o.branch_id = p_branch_id
                     and (p_from_date is null or o.created_at::date >= p_from_date)
                     and (p_to_date is null or o.created_at::date <= p_to_date)
                     and (p_from_date is null or r.receipt_date >= p_from_date)
                     and (p_to_date is null or r.receipt_date <= p_to_date)), 0)
  union all
  select 'subcontract'::text,
         coalesce((select sum(j.planned_quantity) from public.subcontract_jobs j
                   where j.branch_id = p_branch_id
                     and (p_from_date is null or j.created_at::date >= p_from_date)
                     and (p_to_date is null or j.created_at::date <= p_to_date)), 0),
         coalesce((select sum(r.accepted_quantity)
                   from public.subcontract_job_receipts r
                   join public.subcontract_jobs j on j.id = r.subcontract_job_id
                   where j.branch_id = p_branch_id
                     and (p_from_date is null or j.created_at::date >= p_from_date)
                     and (p_to_date is null or j.created_at::date <= p_to_date)
                     and (p_from_date is null or r.receipt_date >= p_from_date)
                     and (p_to_date is null or r.receipt_date <= p_to_date)), 0);
end;
$function$;

revoke all on function public.dashboard_production_summary(uuid,date,date) from public, anon;
grant execute on function public.dashboard_production_summary(uuid,date,date) to authenticated;

comment on function public.dashboard_production_summary(uuid,date,date) is
'Analytics production outputs: planned quantity of orders/jobs created in the period and accepted quantity of receipts in the period, for in-house production and subcontracting; replaces downloading all orders and receipts to sum them in the browser.';

-- ---------------------------------------------------------------------------
-- Stock movement summary for the analytics center: value and count per
-- movement type, month and warehouse inside the period. The client derives
-- manufactured value (production receipts), its monthly split, and
-- purchases by warehouse / warehouse type from these rows.
-- ---------------------------------------------------------------------------
create or replace function public.dashboard_stock_movement_summary(
  p_branch_id uuid,
  p_from_date date,
  p_to_date date
)
returns table(
  movement_type text,
  month_key text,
  warehouse_id uuid,
  warehouse_code text,
  warehouse_name_ar text,
  warehouse_name_en text,
  warehouse_type text,
  total_value numeric,
  movement_count bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  v_organization_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null or (p_from_date is not null and p_to_date is not null and p_to_date < p_from_date) then
    raise exception 'A valid branch and date range are required' using errcode = '22023';
  end if;
  select b.organization_id into v_organization_id
  from public.branches b
  where b.id = p_branch_id;
  if v_organization_id is null then
    raise exception 'Branch not found' using errcode = 'P0002';
  end if;
  if not private.has_any_permission(array['dashboard.view','inventory.view','reports.view'], p_branch_id) then
    raise exception 'Stock movement summary permission required' using errcode = '42501';
  end if;

  return query
  select
    sm.movement_type,
    to_char(sm.movement_date, 'YYYY-MM'),
    w.id,
    w.code,
    w.name_ar,
    w.name_en,
    w.warehouse_type,
    coalesce(sum(sm.quantity_in * sm.unit_cost), 0),
    count(*)
  from public.stock_movements sm
  join public.warehouses w
    on w.id = sm.warehouse_id and w.branch_id = p_branch_id
  where sm.branch_id = p_branch_id
    and sm.movement_type in ('production_receipt', 'subcontract_receipt', 'purchase_invoice')
    and (p_from_date is null or sm.movement_date >= p_from_date)
    and (p_to_date is null or sm.movement_date <= p_to_date)
  group by sm.movement_type, to_char(sm.movement_date, 'YYYY-MM'),
           w.id, w.code, w.name_ar, w.name_en, w.warehouse_type;
end;
$function$;

revoke all on function public.dashboard_stock_movement_summary(uuid,date,date) from public, anon;
grant execute on function public.dashboard_stock_movement_summary(uuid,date,date) to authenticated;

comment on function public.dashboard_stock_movement_summary(uuid,date,date) is
'Analytics stock-movement value/count per type, month and warehouse inside the period; replaces downloading every production/subcontract/purchase movement to aggregate manufactured value and purchases by warehouse in the browser.';
