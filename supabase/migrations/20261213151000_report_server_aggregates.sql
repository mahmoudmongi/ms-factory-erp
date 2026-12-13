-- Server-side report aggregates (performance phase 2/3).
-- The Reports screen previously downloaded every posted journal line and
-- every stock movement and re-aggregated them in the browser; the journal
-- register likewise downloaded all journal lines up front. These four
-- read-only functions move that aggregation into PostgreSQL so the client
-- only receives the rows it displays:
--   * accounting_cash_account_flow - per cash/bank GL account opening,
--     inflow, outflow and closing (the Reports "cashFlow" report basis,
--     account codes starting 10/11, posted journals of the branch).
--   * accounting_journal_totals    - journal-register summary cards
--     (counts and posted debit/credit totals for a date range).
--   * accounting_account_ledger    - one account's posted movements inside
--     a range plus the net opening balance before the range (the statement
--     drill-down in the accounting screen).
--   * inventory_branch_balances    - on-hand quantity/value per product and
--     warehouse from the stock movement ledger up to an as-of instant,
--     including each product's reorder level (inventory and low-stock
--     reports). Value keeps the ledger formula sum((in-out) * unit_cost),
--     the same basis the client aggregation used.
-- All functions are security invoker, require an authenticated user with a
-- branch permission, and are granted to authenticated only.

create or replace function public.accounting_cash_account_flow(
  p_branch_id uuid,
  p_start_date date,
  p_end_date date
)
returns table(
  account_id uuid,
  account_code text,
  account_name_ar text,
  account_name_en text,
  opening_balance numeric,
  cash_inflow numeric,
  cash_outflow numeric,
  closing_balance numeric,
  base_currency text
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  v_organization_id uuid;
  v_base_currency text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null or p_start_date is null or p_end_date is null
     or p_end_date < p_start_date then
    raise exception 'A valid branch and date range are required' using errcode = '22023';
  end if;
  select b.organization_id, o.base_currency
  into v_organization_id, v_base_currency
  from public.branches b
  join public.organizations o on o.id = b.organization_id
  where b.id = p_branch_id;
  if v_organization_id is null then
    raise exception 'Branch not found' using errcode = 'P0002';
  end if;
  if not private.has_permission('reports.view', p_branch_id)
     and not private.has_permission('accounting.view', p_branch_id) then
    raise exception 'Cash account flow report permission required' using errcode = '42501';
  end if;

  return query
  with agg as (
    select
      a.id as agg_account_id,
      coalesce(sum(case when j.journal_date < p_start_date then jl.debit - jl.credit else 0 end), 0) as agg_opening,
      coalesce(sum(case when j.journal_date between p_start_date and p_end_date then jl.debit else 0 end), 0) as agg_inflow,
      coalesce(sum(case when j.journal_date between p_start_date and p_end_date then jl.credit else 0 end), 0) as agg_outflow
    from public.chart_of_accounts a
    join public.journal_lines jl on jl.account_id = a.id
    join public.journals j
      on j.id = jl.journal_id
     and j.branch_id = p_branch_id
     and j.status = 'posted'
     and j.journal_date <= p_end_date
    where a.organization_id = v_organization_id
      and (a.account_code like '10%' or a.account_code like '11%')
    group by a.id
  )
  select
    a.id,
    a.account_code,
    a.name_ar,
    a.name_en,
    agg.agg_opening,
    agg.agg_inflow,
    agg.agg_outflow,
    agg.agg_opening + agg.agg_inflow - agg.agg_outflow,
    v_base_currency
  from agg
  join public.chart_of_accounts a on a.id = agg.agg_account_id
  order by a.account_code;
end;
$function$;

revoke all on function public.accounting_cash_account_flow(uuid,date,date) from public, anon;
grant execute on function public.accounting_cash_account_flow(uuid,date,date) to authenticated;

comment on function public.accounting_cash_account_flow(uuid,date,date) is
'Per cash/bank GL account (codes starting 10/11) opening balance, period inflow/outflow and closing balance from the branch posted journals; server-side replacement for the client-side aggregation in the Reports cash-flow report.';

create or replace function public.accounting_journal_totals(
  p_branch_id uuid,
  p_from_date date,
  p_to_date date
)
returns table(
  total_count bigint,
  posted_count bigint,
  total_debit numeric,
  total_credit numeric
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
  if not private.has_permission('accounting.view', p_branch_id)
     and not private.has_permission('reports.view', p_branch_id) then
    raise exception 'Journal totals permission required' using errcode = '42501';
  end if;

  return query
  with in_range as (
    select j.id, j.status
    from public.journals j
    where j.branch_id = p_branch_id
      and j.organization_id = v_organization_id
      and (p_from_date is null or j.journal_date >= p_from_date)
      and (p_to_date is null or j.journal_date <= p_to_date)
  ),
  posted_lines as (
    select jl.debit as line_debit, jl.credit as line_credit
    from in_range r
    join public.journal_lines jl on jl.journal_id = r.id
    where r.status = 'posted'
  )
  select
    (select count(*) from in_range),
    (select count(*) from in_range where status = 'posted'),
    coalesce((select sum(line_debit) from posted_lines), 0),
    coalesce((select sum(line_credit) from posted_lines), 0);
end;
$function$;

revoke all on function public.accounting_journal_totals(uuid,date,date) from public, anon;
grant execute on function public.accounting_journal_totals(uuid,date,date) to authenticated;

comment on function public.accounting_journal_totals(uuid,date,date) is
'Journal register summary cards: journal counts (all/posted) and posted debit/credit totals for the branch inside an optional date range, aggregated in PostgreSQL instead of downloading every journal line.';

create or replace function public.accounting_account_ledger(
  p_branch_id uuid,
  p_account_id uuid,
  p_start_date date,
  p_end_date date
)
returns table(
  journal_id uuid,
  journal_number text,
  journal_date date,
  journal_description text,
  line_description text,
  debit numeric,
  credit numeric,
  account_code text,
  cost_center_id uuid,
  opening_balance numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  v_organization_id uuid;
  v_opening numeric := 0;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null or p_account_id is null or p_start_date is null
     or p_end_date is null or p_end_date < p_start_date then
    raise exception 'A valid branch, account and date range are required' using errcode = '22023';
  end if;
  select b.organization_id into v_organization_id
  from public.branches b
  where b.id = p_branch_id;
  if v_organization_id is null then
    raise exception 'Branch not found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.chart_of_accounts a
    where a.id = p_account_id and a.organization_id = v_organization_id
  ) then
    raise exception 'Account does not belong to the selected organization' using errcode = '22023';
  end if;
  if not private.has_permission('accounting.view', p_branch_id)
     and not private.has_permission('reports.view', p_branch_id) then
    raise exception 'Account ledger permission required' using errcode = '42501';
  end if;

  select coalesce(sum(jl.debit - jl.credit), 0) into v_opening
  from public.journal_lines jl
  join public.journals j
    on j.id = jl.journal_id
   and j.branch_id = p_branch_id
   and j.status = 'posted'
   and j.journal_date < p_start_date
  where jl.account_id = p_account_id;

  return query
  select
    j.id,
    j.journal_number,
    j.journal_date,
    j.description,
    jl.description,
    jl.debit,
    jl.credit,
    jl.account_code,
    jl.cost_center_id,
    v_opening
  from public.journal_lines jl
  join public.journals j
    on j.id = jl.journal_id
   and j.branch_id = p_branch_id
   and j.status = 'posted'
   and j.journal_date between p_start_date and p_end_date
  where jl.account_id = p_account_id
  order by j.journal_date, j.journal_number, jl.id;
end;
$function$;

revoke all on function public.accounting_account_ledger(uuid,uuid,date,date) from public, anon;
grant execute on function public.accounting_account_ledger(uuid,uuid,date,date) to authenticated;

comment on function public.accounting_account_ledger(uuid,uuid,date,date) is
'One account posted movements inside a range (with journal number/date/description) plus the net debit-minus-credit opening balance before the range; replaces downloading every journal line for the statement drill-down.';

create or replace function public.inventory_branch_balances(
  p_branch_id uuid,
  p_as_of timestamptz
)
returns table(
  product_id uuid,
  sku text,
  product_name_ar text,
  product_name_en text,
  warehouse_id uuid,
  warehouse_code text,
  warehouse_name_ar text,
  warehouse_name_en text,
  quantity_on_hand numeric,
  inventory_value numeric,
  reorder_level numeric,
  base_currency text
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  v_organization_id uuid;
  v_base_currency text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null or p_as_of is null then
    raise exception 'Branch and as-of instant are required' using errcode = '22023';
  end if;
  select b.organization_id, o.base_currency
  into v_organization_id, v_base_currency
  from public.branches b
  join public.organizations o on o.id = b.organization_id
  where b.id = p_branch_id;
  if v_organization_id is null then
    raise exception 'Branch not found' using errcode = 'P0002';
  end if;
  if not private.has_any_permission(array['inventory.view','reports.view'], p_branch_id) then
    raise exception 'Inventory balances permission required' using errcode = '42501';
  end if;

  return query
  select
    p.id,
    p.sku,
    p.name_ar,
    p.name_en,
    w.id,
    w.code,
    w.name_ar,
    w.name_en,
    coalesce(sum(sm.quantity_in - sm.quantity_out), 0),
    coalesce(sum((sm.quantity_in - sm.quantity_out) * sm.unit_cost), 0),
    coalesce(p.reorder_level, 0),
    v_base_currency
  from public.stock_movements sm
  join public.products p
    on p.id = sm.product_id and p.organization_id = v_organization_id
  join public.warehouses w
    on w.id = sm.warehouse_id and w.branch_id = p_branch_id
  where sm.branch_id = p_branch_id
    and sm.movement_date <= p_as_of
  group by p.id, p.sku, p.name_ar, p.name_en, p.reorder_level,
           w.id, w.code, w.name_ar, w.name_en
  order by p.sku, w.code;
end;
$function$;

revoke all on function public.inventory_branch_balances(uuid,timestamptz) from public, anon;
grant execute on function public.inventory_branch_balances(uuid,timestamptz) to authenticated;

comment on function public.inventory_branch_balances(uuid,timestamptz) is
'On-hand quantity and ledger value per product/warehouse from stock_movements up to an as-of instant, with reorder level; server-side replacement for downloading the whole movement ledger in inventory reports.';
