-- Workflow reports supply inventory, payroll and production indicators from PostgreSQL.
create or replace function public.report_workflow_display(
  p_branch_id uuid,p_kind text,p_from timestamptz,p_to timestamptz,p_as_of timestamptz,p_currency text
)
returns table(rows jsonb,metrics jsonb)
language plpgsql stable security invoker set search_path = ''
as $$
begin
  if p_kind in ('inventory','lowStock') then
    return query with source as materialized (
      select b.*,coalesce(b.reorder_level,0)-coalesce(b.quantity_on_hand,0) as deficit
      from public.inventory_branch_balances(p_branch_id,p_as_of) b
      where (p_kind='inventory' and abs(coalesce(b.quantity_on_hand,0))>=0.000001)
        or (p_kind='lowStock' and coalesce(b.reorder_level,0)>0 and coalesce(b.quantity_on_hand,0)<=b.reorder_level)
    ), totals as (
      select count(*) as n,count(distinct nullif(sku,'')) as skus,coalesce(sum(inventory_value),0) as value,
        coalesce(sum(quantity_on_hand),0) as qty,coalesce(sum(reorder_level),0) as reorder,coalesce(sum(deficit),0) as deficit from source
    )
    select coalesce((select jsonb_agg(to_jsonb(s) order by s.sku,s.warehouse_id) from source s),'[]'::jsonb),
      case when p_kind='inventory' then jsonb_build_object('total',t.value,'count',t.n,
        'average',coalesce(t.value/nullif(t.n,0),0),'secondary',t.skus)
      else jsonb_build_object('total',t.n,'count',t.n,'average',t.deficit,'secondary',t.qty,'extra',t.reorder) end from totals t;
  elsif p_kind='production' then
    return query with source as materialized (select * from public.report_production_rows(p_branch_id,p_from,p_to)),
    totals as (select count(*) as n,coalesce(sum(planned_quantity),0) as planned,coalesce(sum(accepted_sum),0) as accepted,
      coalesce(sum(rejected_sum),0) as rejected from source)
    select coalesce((select jsonb_agg(to_jsonb(s)) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.planned,'count',t.n,'average',0,'secondary',t.accepted,'extra',t.rejected) from totals t;
  elsif p_kind='subcontracting' then
    return query with source as materialized (select * from public.report_subcontracting_rows(p_branch_id,p_from,p_to)),
    totals as (select count(*) as n,coalesce(sum(cost_base),0) as cost,coalesce(sum(accepted_sum),0) as accepted,
      coalesce(sum(rejected_sum),0) as rejected from source)
    select coalesce((select jsonb_agg(to_jsonb(s)) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.cost,'count',t.n,'average',0,'secondary',t.accepted,'extra',t.rejected) from totals t;
  elsif p_kind='movementLedger' then
    return query with source as materialized (select * from public.report_movement_ledger(p_branch_id,p_from,p_to)),
    totals as (select count(*) as n,coalesce(sum(value_base),0) as value,coalesce(sum(quantity_in),0) as qty,
      coalesce(sum(quantity_out),0) as outgoing from source)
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
      select p.id as period_id,p.period_code,p.period_end,p.status,i.currency_code,
        coalesce(sum(i.net_salary),0) as amount,
        (array_agg(distinct coalesce(nullif(i.full_name_ar,''),i.employee_number)
          order by coalesce(nullif(i.full_name_ar,''),i.employee_number)))[1:3] as names_ar,
        (array_agg(distinct coalesce(nullif(i.full_name_en,''),nullif(i.full_name_ar,''),i.employee_number)
          order by coalesce(nullif(i.full_name_en,''),nullif(i.full_name_ar,''),i.employee_number)))[1:3] as names_en,
        count(distinct i.employee_id) as employee_count
      from periods p join items i on i.payroll_period_id=p.id
      group by p.id,p.period_code,p.period_end,p.status,i.currency_code
    ), totals as (
      select (select count(*) from periods) as n,(select count(distinct employee_id) from items) as employees,
        coalesce((select sum(net_salary) from items where currency_code=p_currency),0) as amount
    )
    select coalesce((select jsonb_agg(to_jsonb(g) order by g.period_end desc,g.currency_code) from grouped g),'[]'::jsonb),
      jsonb_build_object('total',t.amount,'count',t.n,'average',coalesce(t.amount/nullif(t.n,0),0),'secondary',t.employees) from totals t;
  else raise exception 'Unsupported workflow report kind' using errcode='22023';
  end if;
end;
$$;
