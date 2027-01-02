-- Report consistency fixes:
--   1) Item profitability summary cards use the same rows as the table
--      (products with no recorded cost are not counted as 100% profit).
--   2) Invoice aging uses the single owner of per-invoice remaining
--      (dashboard_invoice_outstanding): posted vouchers, returns, refunds
--      and the FIFO allocation of unallocated party vouchers.
--   3) Party aging and dashboard receivables/payables read the 1200/2100
--      control accounts, so they match the trial balance and the parties page.
--   4) Received production value includes subcontract receipts.
--   5) Inventory report uses the same inventory_valuation as the dashboard,
--      and the dashboard inventory card reports stock only (WIP is separate).

-- 1) profitability metrics restricted to costed products ----------------------
CREATE OR REPLACE FUNCTION public.report_operational_finance_display(
  p_branch_id uuid,p_kind text,p_from date,p_to date
)
RETURNS TABLE(rows jsonb,metrics jsonb)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
begin
  if p_kind in ('sales','purchases') then
    return query with source as materialized (
      select * from public.report_document_totals(p_branch_id,
        case when p_kind='sales' then 'sales_invoice' else 'purchase_invoice' end,p_from,p_to)
    ), totals as (
      select count(*) as n,coalesce(sum(amount_base),0) as amount,count(distinct party_id) as parties from source
    )
    select coalesce((select jsonb_agg(to_jsonb(s) order by s.document_date desc,s.id) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.amount,'count',t.n,'average',coalesce(t.amount/nullif(t.n,0),0),'secondary',t.parties) from totals t;
  elsif p_kind='returns' then
    return query with source as materialized (select * from public.report_returns_rows(p_branch_id,p_from,p_to)),
    totals as (select count(*) as n,coalesce(sum(amount_base),0) as amount,count(distinct party_id) as parties from source)
    select coalesce((select jsonb_agg(to_jsonb(s) order by s.return_date desc,s.id) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.amount,'count',t.n,'average',coalesce(t.amount/nullif(t.n,0),0),'secondary',t.parties) from totals t;
  elsif p_kind='treasury' then
    return query with source as materialized (select * from public.report_treasury_rows(p_branch_id,p_from,p_to)),
    totals as (select count(*) as n,coalesce(sum(amount_base),0) as amount,count(distinct party_id) as parties from source)
    select coalesce((select jsonb_agg(to_jsonb(s) order by s.document_date desc,s.id) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.amount,'count',t.n,'average',coalesce(t.amount/nullif(t.n,0),0),'secondary',t.parties) from totals t;
  elsif p_kind in ('topCustomers','topSuppliers') then
    return query with source as materialized (
      select * from public.report_top_parties(p_branch_id,case when p_kind='topCustomers' then 'sales_invoice' else 'purchase_invoice' end,p_from,p_to)
    ), totals as (select count(*) as n,coalesce(sum(amount_base),0) as amount,coalesce(max(amount_base),0) as largest,
      coalesce(sum(doc_count),0) as documents from source)
    select coalesce((select jsonb_agg(to_jsonb(s) order by s.amount_base desc,s.party_id) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.amount,'count',t.n,'average',coalesce(t.amount/nullif(t.n,0),0),
        'secondary',t.largest,'extra',t.documents) from totals t;
  elsif p_kind in ('topProducts','profitability') then
    return query with source as materialized (select * from public.report_top_products(p_branch_id,p_from,p_to)),
    totals as (
      select count(*) as n,
             count(*) filter(where cost_base>0) as cost_n,
             coalesce(sum(revenue_base),0) as amount,
             coalesce(sum(revenue_base) filter(where cost_base>0),0) as costed_amount,
             coalesce(sum(cost_base) filter(where cost_base>0),0) as cost,
             coalesce(max(revenue_base),0) as largest,
             coalesce(sum(quantity),0) as quantity
      from source
    )
    select coalesce((select jsonb_agg(to_jsonb(s) order by s.revenue_base desc,s.product_id) from source s),'[]'::jsonb),
      case when p_kind='topProducts' then jsonb_build_object('total',t.amount,'count',t.n,
        'average',coalesce(t.amount/nullif(t.n,0),0),'secondary',t.largest,'extra',t.quantity)
      else jsonb_build_object('total',t.costed_amount,'count',t.cost_n,
        'average',t.costed_amount-t.cost,'secondary',t.cost,'extra',t.costed_amount-t.cost) end
    from totals t;
  else
    raise exception 'Unsupported report kind' using errcode='22023';
  end if;
end;
$$;

-- 2) invoice remaining follows the settlement owner ---------------------------
CREATE OR REPLACE FUNCTION public.report_invoice_remaining(p_branch_id uuid, p_document_type text, p_as_of date)
RETURNS TABLE(id uuid, document_number text, document_date date, due_date date, party_id uuid, party_name_ar text, party_name_en text, currency_code text, exchange_rate numeric, remaining_base numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null or p_as_of is null then raise exception 'A valid branch and as-of date are required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','sales.view','purchases.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  select i.invoice_id as id,
         i.document_number,
         i.document_date,
         i.due_date,
         i.party_id,
         pa.name_ar::text,
         pa.name_en::text,
         i.currency_code,
         i.exchange_rate,
         i.remaining * coalesce(nullif(i.exchange_rate,0),1) as remaining_base
  from public.dashboard_invoice_outstanding(p_branch_id, p_as_of) i
  left join public.parties pa on pa.id = i.party_id
  where i.document_type = p_document_type
    and i.remaining > 0.005
  order by i.document_date desc, i.invoice_id desc;
end;
$function$;

revoke all on function public.report_invoice_remaining(uuid,text,date) from public, anon;
grant execute on function public.report_invoice_remaining(uuid,text,date) to authenticated;

-- 3a) party aging summary reads 1200 and 2100 separately ----------------------
CREATE OR REPLACE FUNCTION public.report_party_aging_summary(p_branch_id uuid, p_as_of date)
RETURNS TABLE(party_id uuid, party_name_ar text, party_name_en text, receivable numeric, payable numeric, document_count bigint, oldest_due date, overdue_base numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null then raise exception 'A valid branch is required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','sales.view','purchases.view','parties.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  with org as (select b.organization_id from public.branches b where b.id = p_branch_id),
  invoices as materialized (
    select r.party_id, coalesce(r.due_date, r.document_date) as due_date, r.remaining_base
    from public.report_invoice_remaining(p_branch_id, 'sales_invoice', p_as_of) r
    union all
    select r.party_id, coalesce(r.due_date, r.document_date), r.remaining_base
    from public.report_invoice_remaining(p_branch_id, 'purchase_invoice', p_as_of) r
  ),
  grouped as (
    select i.party_id, count(*) as n, min(i.due_date) as oldest,
           coalesce(sum(i.remaining_base) filter (where i.due_date < p_as_of), 0) as overdue
    from invoices i group by i.party_id
  ),
  balances as materialized (
    select jl.party_id,
           coalesce(sum(case when jl.account_code = '1200' then jl.debit - jl.credit else 0 end), 0) as receivable,
           coalesce(sum(case when jl.account_code = '2100' then jl.credit - jl.debit else 0 end), 0) as payable
    from public.journals j
    join public.journal_lines jl on jl.journal_id = j.id
    cross join org
    where j.organization_id = org.organization_id
      and j.status = 'posted'
      and (p_as_of is null or j.journal_date <= p_as_of)
      and jl.account_code in ('1200', '2100')
      and jl.party_id is not null
    group by jl.party_id
  ),
  ids as (
    select g.party_id from grouped g union select b.party_id from balances b
  )
  select i.party_id, p.name_ar::text, p.name_en::text,
         coalesce(b.receivable, 0), coalesce(b.payable, 0),
         coalesce(g.n, 0), g.oldest, coalesce(g.overdue, 0)
  from ids i
  left join grouped g on g.party_id is not distinct from i.party_id
  left join balances b on b.party_id is not distinct from i.party_id
  left join public.parties p on p.id = i.party_id
  where abs(coalesce(b.receivable, 0) - coalesce(b.payable, 0)) > 0.005 or coalesce(g.n, 0) > 0
  order by abs(coalesce(b.receivable, 0) - coalesce(b.payable, 0)) desc;
end;
$function$;

revoke all on function public.report_party_aging_summary(uuid,date) from public, anon;
grant execute on function public.report_party_aging_summary(uuid,date) to authenticated;

-- 3b) dashboard receivables/payables = 1200/2100 control accounts ------------
CREATE OR REPLACE FUNCTION public.dashboard_party_balance_totals(p_organization_id uuid, p_as_of_date date)
RETURNS TABLE(receivables numeric, payables numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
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
  select
    coalesce(sum(case when jl.account_code = '1200' then jl.debit - jl.credit else 0 end), 0),
    coalesce(sum(case when jl.account_code = '2100' then jl.credit - jl.debit else 0 end), 0)
  from public.journals j
  join public.journal_lines jl on jl.journal_id = j.id
  where j.organization_id = p_organization_id
    and j.status = 'posted'
    and (p_as_of_date is null or j.journal_date <= p_as_of_date)
    and jl.account_code in ('1200', '2100');
end;
$function$;

revoke all on function public.dashboard_party_balance_totals(uuid, date) from public, anon;
grant execute on function public.dashboard_party_balance_totals(uuid, date) to authenticated, service_role;

-- 4) received production value includes subcontract receipts ----------------
CREATE OR REPLACE FUNCTION public.dashboard_operational_display(p_branch_id uuid,p_from_date date,p_to_date date)
RETURNS TABLE(metrics jsonb,production_months jsonb,purchases_warehouses jsonb,purchases_types jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  with movements as materialized (
    select * from public.dashboard_stock_movement_summary(p_branch_id,p_from_date,p_to_date)
  ), production as (
    select month_key,coalesce(sum(total_value),0) as value from movements
    where movement_type in ('production_receipt','subcontract_receipt') group by month_key
  ), production_totals as (
    select coalesce(sum(total_value),0) as value, coalesce(sum(movement_count),0) as count
    from movements where movement_type in ('production_receipt','subcontract_receipt')
  ), purchases as (
    select max(warehouse_name_ar) as name_ar,max(warehouse_name_en) as name_en,sum(total_value) as value
    from movements where movement_type='purchase_invoice' group by warehouse_id
    having sum(total_value)>0 order by sum(total_value) desc,warehouse_id limit 8
  ), types as (
    select coalesce(warehouse_type,'other') as kind,sum(total_value) as value from movements
    where movement_type='purchase_invoice' group by coalesce(warehouse_type,'other') having sum(total_value)>0
  )
  select jsonb_build_object(
    'manufactured',(select value from production_totals),
    'production_count',(select count from production_totals),
    'movement_count',(select count(*) from public.stock_movements m where m.branch_id=p_branch_id
      and (p_from_date is null or m.movement_date>=p_from_date) and (p_to_date is null or m.movement_date<=p_to_date)),
    'open_orders',(select count(*) from public.production_orders p where p.branch_id=p_branch_id
      and p.status in ('draft','released','in_progress','ready_to_receive'))
      +(select count(*) from public.subcontract_jobs s where s.branch_id=p_branch_id
      and s.status in ('draft','in_progress','ready_to_receive'))
  ),coalesce((select jsonb_object_agg(p.month_key,p.value) from production p where p.month_key is not null),'{}'::jsonb),
    coalesce((select jsonb_agg(to_jsonb(p) order by p.value desc) from purchases p),'[]'::jsonb),
    coalesce((select jsonb_agg(to_jsonb(t) order by t.value desc) from types t),'[]'::jsonb);
$$;

-- 5a) inventory report values like inventory_valuation ------------------------
CREATE OR REPLACE FUNCTION public.inventory_branch_balances(p_branch_id uuid, p_as_of timestamp with time zone)
RETURNS TABLE(product_id uuid, sku text, product_name_ar text, product_name_en text, warehouse_id uuid, warehouse_code text, warehouse_name_ar text, warehouse_name_en text, quantity_on_hand numeric, inventory_value numeric, reorder_level numeric, base_currency text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
declare v_organization_id uuid; v_base_currency text; v_use_layers boolean;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_branch_id is null or p_as_of is null then raise exception 'Branch and as-of instant are required' using errcode='22023'; end if;
  select b.organization_id,o.base_currency into v_organization_id,v_base_currency
  from public.branches b join public.organizations o on o.id=b.organization_id where b.id=p_branch_id;
  if v_organization_id is null then raise exception 'Branch not found' using errcode='P0002'; end if;
  if not private.has_any_permission(array['inventory.view','reports.view'],p_branch_id) then
    raise exception 'Inventory balances permission required' using errcode='42501';
  end if;
  v_use_layers:=p_as_of>=now()-interval '1 day';

  if v_use_layers then
    return query
    select v.product_id, v.sku, v.product_name_ar, v.product_name_en,
           v.warehouse_id, v.warehouse_code, v.warehouse_name_ar, v.warehouse_name_en,
           sum(v.quantity_on_hand)::numeric, sum(v.inventory_value)::numeric,
           coalesce(max(p.reorder_level),0), v_base_currency
    from public.inventory_valuation v
    join public.products p on p.id=v.product_id
    where v.branch_id=p_branch_id and v.product_kind<>'service'
    group by v.product_id, v.sku, v.product_name_ar, v.product_name_en,
             v.warehouse_id, v.warehouse_code, v.warehouse_name_ar, v.warehouse_name_en
    order by v.sku, v.warehouse_code;
  else
    return query
    with layer_values as materialized (
      select l.product_id, l.warehouse_id,
             sum(l.quantity_remaining * l.unit_cost) as value
      from public.stock_cost_layers l
      where l.branch_id = p_branch_id and l.quantity_remaining > 0
      group by l.product_id, l.warehouse_id
    )
    select p.id,p.sku,p.name_ar,p.name_en,w.id,w.code,w.name_ar,w.name_en,
      coalesce(sum(sm.quantity_in-sm.quantity_out),0),
      coalesce(sum((sm.quantity_in-sm.quantity_out)*sm.unit_cost),0),
      coalesce(p.reorder_level,0),v_base_currency
    from public.stock_movements sm
    join public.products p on p.id=sm.product_id and p.organization_id=v_organization_id
    join public.warehouses w on w.id=sm.warehouse_id and w.branch_id=p_branch_id
    where sm.branch_id=p_branch_id and sm.movement_date<=p_as_of
    group by p.id,p.sku,p.name_ar,p.name_en,p.reorder_level,w.id,w.code,w.name_ar,w.name_en
    order by p.sku,w.code;
  end if;
end
$function$;

revoke all on function public.inventory_branch_balances(uuid,timestamp with time zone) from public, anon;
grant execute on function public.inventory_branch_balances(uuid,timestamp with time zone) to authenticated;

-- 5b) dashboard inventory card is stock only, WIP is not inventory ------------
CREATE OR REPLACE FUNCTION public.dashboard_inventory_summary(p_branch_id uuid)
RETURNS TABLE(total_value numeric, item_count bigint, total_units numeric, low_stock_count bigint, warehouses jsonb)
LANGUAGE plpgsql STABLE SET search_path = ''
AS $function$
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
  from raw r
  group by r.product_id,r.warehouse_id,r.warehouse_name_ar,r.warehouse_name_en
 ), warehouse_totals as (
  select warehouse_id,warehouse_name_ar,warehouse_name_en,sum(value) value
  from valuation group by warehouse_id,warehouse_name_ar,warehouse_name_en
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
  from warehouse_totals
 )
 select coalesce((select sum(value) from valuation),0),
   (select count(distinct r.product_id) from raw r where r.quantity_on_hand>0),
   coalesce((select sum(quantity_on_hand) from raw),0),
   (select low_count from low_stock),
   coalesce((select rows from warehouse_values),'[]'::jsonb);
end
$function$;
