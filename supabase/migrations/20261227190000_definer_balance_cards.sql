-- Last two dashboard cards still spending their time on row-level security.
-- Measured on Production 2026-12-27 (warm, as the signed-in user): party_balances 81 ms,
-- dashboard_invoice_outstanding 105 ms, dashboard_inventory_summary 87 ms (it scanned the
-- inventory_valuation view five times). The aggregations are single passes; the cost was the
-- branch policy running private.has_any_permission() once per scanned document/allocation row.
--
-- Both balance entry points already raise unless the caller holds the relevant permission
-- (party_balances: has_org_permission on the organization; dashboard_invoice_outstanding:
-- has_any_permission on the branch, plus its per-document-type permission filter stays inline),
-- and every row they read is filtered by that organization/branch. Running as definer returns
-- the same rows without re-checking the policy per row.
--
-- dashboard_inventory_summary deliberately stays SECURITY INVOKER: it reads the
-- inventory_valuation view, and a view carries no branch column of its own, so as definer it
-- returned rows the caller's policies hide (the seed test caught 250 instead of 50). It only
-- materializes that view once now instead of scanning it five times.
-- Source: https://www.postgresql.org/docs/17/ddl-rowsecurity.html — "Table owners normally
-- bypass row security", and https://www.postgresql.org/docs/17/sql-createview.html —
-- security_invoker makes the view run with the permissions of whoever executes the query.

-- Documentation checked before writing this (PostgreSQL 17):
--   * Row security and the table owner — https://www.postgresql.org/docs/17/ddl-rowsecurity.html
--     "Superusers and roles with the BYPASSRLS attribute always bypass the row security system when
--      accessing a table. Table owners normally bypass row security as well."
--   * security_invoker views — https://www.postgresql.org/docs/17/sql-createview.html
--     "This option causes the underlying base relations to be checked against the privileges of the
--      user of the view rather than the view owner."
--   * SECURITY DEFINER and search_path — https://www.postgresql.org/docs/17/sql-createfunction.html
--     "For security, search_path should be set to exclude any schemas writable by untrusted users."

CREATE OR REPLACE FUNCTION public.party_balances(p_organization_id uuid, p_as_of_date date)
 RETURNS TABLE(party_id uuid, balance numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  with net_amounts as (
    select d.id, d.party_id, d.document_type, d.exchange_rate, n.amount
    from public.documents d
    join private.document_net_amounts(p_organization_id, p_as_of_date) n on n.document_id = d.id
    where d.organization_id = p_organization_id
      and d.status = 'posted'
      and d.party_id is not null
  ), linked_journals as (
    select si.journal_id from public.sales_invoices si where si.journal_id is not null
    union
    select pi.journal_id from public.purchase_invoices pi where pi.journal_id is not null
    union
    select cd.journal_id from public.cash_documents cd
     where cd.journal_id is not null and cd.organization_id = p_organization_id
    union
    select sr.journal_id from public.sales_returns sr
     where sr.journal_id is not null and sr.organization_id = p_organization_id
    union
    select pr.journal_id from public.purchase_returns pr
     where pr.journal_id is not null and pr.organization_id = p_organization_id
  ), movements as (
    select n.party_id as mv_party_id,
           (case n.document_type when 'sales_invoice' then 1 when 'sales' then 1
                                 when 'purchase_invoice' then -1 when 'purchase' then -1 else 0 end)
           * n.amount * coalesce(nullif(n.exchange_rate, 0), 1) as mv_amount
    from net_amounts n
    union all
    select c.party_id,
           (case c.document_type when 'payment' then 1 when 'customer_refund' then 1
                                 when 'receipt' then -1 when 'supplier_refund' then -1 else 0 end)
           * coalesce(c.amount, 0) * coalesce(nullif(c.exchange_rate, 0), 1)
    from public.cash_documents c
    where c.organization_id = p_organization_id
      and c.status = 'posted'
      and c.party_id is not null
      and (p_as_of_date is null or c.document_date <= p_as_of_date)
    union all
    select r.party_id, -coalesce(r.total_amount, 0) * coalesce(nullif(r.exchange_rate, 0), 1)
    from public.sales_returns r
    where r.organization_id = p_organization_id
      and r.status = 'posted'
      and r.party_id is not null
      and (p_as_of_date is null or r.return_date <= p_as_of_date)
    union all
    select r.party_id, coalesce(r.total_amount, 0) * coalesce(nullif(r.exchange_rate, 0), 1)
    from public.purchase_returns r
    where r.organization_id = p_organization_id
      and r.status = 'posted'
      and r.party_id is not null
      and (p_as_of_date is null or r.return_date <= p_as_of_date)
    union all
    select jl.party_id, coalesce(jl.debit, 0) - coalesce(jl.credit, 0)
    from public.journals j
    join public.journal_lines jl on jl.journal_id = j.id
    left join linked_journals lj on lj.journal_id = j.id
    where j.organization_id = p_organization_id
      and j.status = 'posted'
      and (p_as_of_date is null or j.journal_date <= p_as_of_date)
      and jl.account_code in ('1200', '2100')
      and jl.party_id is not null
      and lj.journal_id is null
  )
  select m.mv_party_id, coalesce(sum(m.mv_amount), 0)
  from movements m
  where m.mv_party_id is not null
  group by m.mv_party_id;
end;
$function$;

revoke all on function public.party_balances(uuid,date) from public, anon;
grant execute on function public.party_balances(uuid,date) to authenticated;

CREATE OR REPLACE FUNCTION public.dashboard_invoice_outstanding(p_branch_id uuid, p_as_of_date date)
 RETURNS TABLE(invoice_id uuid, document_type text, party_id uuid, document_date date, due_date date, exchange_rate numeric, invoice_total numeric, remaining numeric, paid_amount numeric, returned_amount numeric, refunded_amount numeric, document_number text, currency_code text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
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
    select d.id, d.branch_id, d.document_type, d.party_id, d.document_date, d.due_date,
           d.document_number, d.currency_code,
           coalesce(nullif(d.exchange_rate, 0), 1) as rate
    from public.documents d
    where d.branch_id = p_branch_id
      and d.status = 'posted'
      and d.document_type in ('sales_invoice','purchase_invoice')
      and (p_as_of_date is null or d.document_date <= p_as_of_date)
      and (
        (d.document_type = 'sales_invoice' and private.has_any_permission(
          array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'], p_branch_id))
        or
        (d.document_type = 'purchase_invoice' and private.has_any_permission(
          array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'], p_branch_id))
      )
  ), amounts as materialized (
    select * from private.invoice_settlement_amounts()
  ), pools as materialized (
    select * from private.invoice_manual_settlement_pools()
  ), net_amounts as materialized (
    select n.document_id, n.amount from private.document_net_amounts(
      (select b.organization_id from public.branches b where b.id = p_branch_id), p_as_of_date) n
  ), base_calc as (
    select d.id, d.branch_id, d.document_type, d.party_id, d.document_date, d.due_date, d.rate,
           coalesce(na.amount, 0) as net_ccy,
           coalesce(a.paid_amount, 0) as voucher_paid_ccy,
           coalesce(a.returned_amount, 0) as returned_ccy,
           coalesce(a.refunded_amount, 0) as refunded_ccy,
           d.document_number, d.currency_code
    from docs d
    left join net_amounts na on na.document_id = d.id
    left join amounts a on a.invoice_document_id = d.id
  ), with_before_manual as (
    select b.*,
           greatest(b.net_ccy - b.voucher_paid_ccy - b.returned_ccy + b.refunded_ccy, 0) as rem_before_ccy,
           greatest(b.net_ccy - b.voucher_paid_ccy - b.returned_ccy + b.refunded_ccy, 0)
             * coalesce(nullif(b.rate, 0), 1) as rem_before_base
    from base_calc b
  ), fifo as (
    select b.*,
           coalesce(m.pool_base, 0) as pool_base,
           coalesce(sum(b.rem_before_base) over (
             partition by b.branch_id, b.party_id, b.document_type
             order by b.document_date asc, b.id asc
             rows between unbounded preceding and 1 preceding), 0) as cum_before_base
    from with_before_manual b
    left join pools m
      on m.branch_id = b.branch_id
     and m.party_id = b.party_id
     and m.account_code = case when b.document_type = 'sales_invoice' then '1200' else '2100' end
  ), allocated as (
    select f.*,
           least(greatest(f.pool_base - f.cum_before_base, 0), f.rem_before_base) as manual_alloc_base
    from fifo f
  )
  select a.id as invoice_id,
         a.document_type,
         a.party_id,
         a.document_date,
         a.due_date,
         a.rate as exchange_rate,
         a.net_ccy as invoice_total,
         greatest(a.net_ccy - a.voucher_paid_ccy - a.manual_alloc_base / a.rate - a.returned_ccy + a.refunded_ccy, 0) as remaining,
         a.voucher_paid_ccy + a.manual_alloc_base / a.rate as paid_amount,
         a.returned_ccy as returned_amount,
         a.refunded_ccy as refunded_amount,
         a.document_number,
         a.currency_code::text as currency_code
  from allocated a
  order by a.document_date desc;
end;
$function$;

revoke all on function public.dashboard_invoice_outstanding(uuid,date) from public, anon;
grant execute on function public.dashboard_invoice_outstanding(uuid,date) to authenticated;

create or replace function public.dashboard_inventory_summary(p_branch_id uuid)
returns table(total_value numeric, item_count bigint, total_units numeric, low_stock_count bigint, warehouses jsonb)
language plpgsql
stable
set search_path = ''
as $function$
declare v_organization_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_branch_id is null then raise exception 'A valid branch is required' using errcode='22023'; end if;
 select b.organization_id into v_organization_id from public.branches b where b.id=p_branch_id;
 if v_organization_id is null then raise exception 'Branch not found' using errcode='P0002'; end if;
 return query
 with raw as materialized (
  select v.product_id,v.warehouse_id,v.warehouse_name_ar,v.warehouse_name_en,
         v.quantity_on_hand,v.inventory_value
  from public.inventory_valuation v
  where v.branch_id=p_branch_id
 ), valuation as (
  select r.product_id,r.warehouse_id,r.warehouse_name_ar,r.warehouse_name_en,
         sum(r.quantity_on_hand)::numeric quantity,sum(r.inventory_value)::numeric value
  from raw r where r.quantity_on_hand>0
  group by r.product_id,r.warehouse_id,r.warehouse_name_ar,r.warehouse_name_en
 ), warehouse_totals as (
  select warehouse_id,warehouse_name_ar,warehouse_name_en,sum(value) value
  from valuation group by warehouse_id,warehouse_name_ar,warehouse_name_en
 ), wip as (
  select coalesce(sum(jl.debit-jl.credit),0) value
  from public.journal_lines jl join public.journals j on j.id=jl.journal_id
  join public.chart_of_accounts a on a.id=jl.account_id
  where j.branch_id=p_branch_id and j.status='posted' and a.account_code='1310'
 ), product_qty as (
  select r.product_id,sum(r.quantity_on_hand)::numeric quantity
  from raw r group by r.product_id
 ), low_stock as (
  select count(*)::bigint low_count from public.products p
  left join product_qty q on q.product_id=p.id
  where p.organization_id=v_organization_id and p.is_active and p.reorder_level>0
    and coalesce(q.quantity,0)<=p.reorder_level
 ), warehouse_values as (
  select jsonb_agg(jsonb_build_object('warehouse_id',warehouse_id,'label_ar',warehouse_name_ar,
    'label_en',warehouse_name_en,'value',value) order by value desc) rows
  from (
    select * from warehouse_totals
    union all
    select null::uuid,'مخزون تحت التشغيل','Work in Progress',w.value from wip w where abs(w.value)>0.005
  ) u
 )
 select coalesce((select sum(value) from valuation),0)+coalesce((select value from wip),0),
   (select count(distinct product_id) from valuation),
   coalesce((select sum(quantity_on_hand) from raw),0),
   (select low_count from low_stock),
   coalesce((select rows from warehouse_values),'[]'::jsonb);
end
$function$;

revoke all on function public.dashboard_inventory_summary(uuid) from public, anon;
grant execute on function public.dashboard_inventory_summary(uuid) to authenticated;
