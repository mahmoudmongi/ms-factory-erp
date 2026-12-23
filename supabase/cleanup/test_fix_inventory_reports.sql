-- Test-only: reports must use FIFO layer value for current stock, not the
-- historical movement unit_cost. Current inventory report also shows WIP.
begin;

create or replace function public.inventory_branch_balances(
  p_branch_id uuid,p_as_of timestamptz
)
returns table(product_id uuid,sku text,product_name_ar text,product_name_en text,
  warehouse_id uuid,warehouse_code text,warehouse_name_ar text,warehouse_name_en text,
  quantity_on_hand numeric,inventory_value numeric,reorder_level numeric,base_currency text)
language plpgsql stable security invoker set search_path=''
as $function$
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

  return query
  select p.id,p.sku,p.name_ar,p.name_en,w.id,w.code,w.name_ar,w.name_en,
    coalesce(sum(sm.quantity_in-sm.quantity_out),0),
    case when v_use_layers then coalesce((
      select sum(l.quantity_remaining*l.unit_cost) from public.stock_cost_layers l
      where l.branch_id=p_branch_id and l.product_id=p.id and l.warehouse_id=w.id
        and l.quantity_remaining>0),0)
    else coalesce(sum((sm.quantity_in-sm.quantity_out)*sm.unit_cost),0) end,
    coalesce(p.reorder_level,0),v_base_currency
  from public.stock_movements sm
  join public.products p on p.id=sm.product_id and p.organization_id=v_organization_id
  join public.warehouses w on w.id=sm.warehouse_id and w.branch_id=p_branch_id
  where sm.branch_id=p_branch_id and sm.movement_date<=p_as_of
  group by p.id,p.sku,p.name_ar,p.name_en,p.reorder_level,w.id,w.code,w.name_ar,w.name_en
  order by p.sku,w.code;
end
$function$;

create or replace function public.report_workflow_display(
  p_branch_id uuid,p_kind text,p_from timestamptz,p_to timestamptz,p_as_of timestamptz,p_currency text
)
returns table(rows jsonb,metrics jsonb)
language plpgsql stable security invoker set search_path=''
as $function$
declare v_currency text;
begin
  if p_kind in ('inventory','lowStock') then
    select o.base_currency into v_currency from public.branches b join public.organizations o on o.id=b.organization_id where b.id=p_branch_id;
    return query
    with base as materialized (
      select b.*,coalesce(b.reorder_level,0)-coalesce(b.quantity_on_hand,0) deficit
      from public.inventory_branch_balances(p_branch_id,p_as_of) b
      where (p_kind='inventory' and abs(coalesce(b.quantity_on_hand,0))>=0.000001)
        or (p_kind='lowStock' and coalesce(b.reorder_level,0)>0 and coalesce(b.quantity_on_hand,0)<=b.reorder_level)
    ), wip as (
      select coalesce(sum(jl.debit-jl.credit),0) value
      from public.journal_lines jl join public.journals j on j.id=jl.journal_id
      join public.chart_of_accounts a on a.id=jl.account_id
      where j.branch_id=p_branch_id and j.status='posted' and a.account_code='1310'
    ), source as materialized (
      select * from base
      union all
      select null::uuid,'WIP'::text,'مخزون تحت التشغيل'::text,'Work in Progress'::text,
        null::uuid,'WIP'::text,'مخزون تحت التشغيل'::text,'Work in Progress'::text,
        0::numeric,w.value,0::numeric,coalesce(v_currency,'EGP'),0::numeric
      from wip w where p_kind='inventory' and abs(w.value)>0.005
    ), totals as (
      select count(*) n,count(distinct nullif(sku,'')) skus,coalesce(sum(inventory_value),0) value,
        coalesce(sum(quantity_on_hand),0) qty,coalesce(sum(reorder_level),0) reorder,coalesce(sum(deficit),0) deficit
      from source
    )
    select coalesce((select jsonb_agg(to_jsonb(s) order by s.sku,s.warehouse_id) from source s),'[]'::jsonb),
      case when p_kind='inventory' then jsonb_build_object('total',t.value,'count',t.n,
        'average',coalesce(t.value/nullif(t.n,0),0),'secondary',t.skus)
      else jsonb_build_object('total',t.n,'count',t.n,'average',t.deficit,'secondary',t.qty,'extra',t.reorder) end
    from totals t;
  elsif p_kind='production' then
    return query with source as materialized (select * from public.report_production_rows(p_branch_id,p_from,p_to)),
    totals as (select count(*) n,coalesce(sum(planned_quantity),0) planned,coalesce(sum(accepted_sum),0) accepted,
      coalesce(sum(rejected_sum),0) rejected from source)
    select coalesce((select jsonb_agg(to_jsonb(s)) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.planned,'count',t.n,'average',0,'secondary',t.accepted,'extra',t.rejected) from totals t;
  elsif p_kind='subcontracting' then
    return query with source as materialized (select * from public.report_subcontracting_rows(p_branch_id,p_from,p_to)),
    totals as (select count(*) n,coalesce(sum(cost_base),0) cost,coalesce(sum(accepted_sum),0) accepted,
      coalesce(sum(rejected_sum),0) rejected from source)
    select coalesce((select jsonb_agg(to_jsonb(s)) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.cost,'count',t.n,'average',0,'secondary',t.accepted,'extra',t.rejected) from totals t;
  elsif p_kind='movementLedger' then
    return query with source as materialized (select * from public.report_movement_ledger(p_branch_id,p_from,p_to)),
    totals as (select count(*) n,coalesce(sum(value_base),0) value,coalesce(sum(quantity_in),0) qty,
      coalesce(sum(quantity_out),0) outgoing from source)
    select coalesce((select jsonb_agg(to_jsonb(s) order by s.movement_date desc,s.id) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.value,'count',t.n,'average',0,'secondary',t.qty,'extra',t.outgoing) from totals t;
  elsif p_kind='payroll' then
    return query with periods as materialized (
      select p.id,p.period_code,p.period_end,p.status from public.hr_payroll_periods p
      where p.branch_id=p_branch_id and p.status='posted'
        and (p_from is null or p.period_end>=p_from::date) and (p_to is null or p.period_end<=p_to::date)
    ), items as materialized (
      select i.payroll_period_id,i.employee_id,i.net_salary,i.currency_code,e.full_name_ar,e.full_name_en,e.employee_number
      from public.hr_payroll_items i join periods p on p.id=i.payroll_period_id
      left join public.hr_employees e on e.id=i.employee_id
    ), grouped as (
      select p.id period_id,p.period_code,p.period_end,p.status,i.currency_code,
        coalesce(sum(i.net_salary),0) amount,
        (array_agg(distinct coalesce(nullif(i.full_name_ar,''),i.employee_number)
          order by coalesce(nullif(i.full_name_ar,''),i.employee_number)))[1:3] names_ar,
        (array_agg(distinct coalesce(nullif(i.full_name_en,''),nullif(i.full_name_ar,''),i.employee_number)
          order by coalesce(nullif(i.full_name_en,''),nullif(i.full_name_ar,''),i.employee_number)))[1:3] names_en,
        count(distinct i.employee_id) employee_count
      from periods p join items i on i.payroll_period_id=p.id
      group by p.id,p.period_code,p.period_end,p.status,i.currency_code
    ), totals as (
      select (select count(*) from periods) n,(select count(distinct employee_id) from items) employees,
        coalesce((select sum(net_salary) from items where currency_code=p_currency),0) amount
    )
    select coalesce((select jsonb_agg(to_jsonb(g) order by g.period_end desc,g.currency_code) from grouped g),'[]'::jsonb),
      jsonb_build_object('total',t.amount,'count',t.n,'average',coalesce(t.amount/nullif(t.n,0),0),'secondary',t.employees) from totals t;
  else raise exception 'Unsupported workflow report kind' using errcode='22023';
  end if;
end
$function$;

commit;
