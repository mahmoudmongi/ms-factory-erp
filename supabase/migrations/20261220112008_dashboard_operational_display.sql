-- Return balances and operational chart totals in display-ready form.
create or replace function public.report_party_aging_display(p_branch_id uuid,p_as_of date)
returns table(rows jsonb,metrics jsonb)
language sql stable security invoker set search_path = ''
as $$
  with parties as materialized (select * from public.report_party_aging_summary(p_branch_id,p_as_of)),
  totals as (
    select count(*) as n,coalesce(sum(p.receivable),0) as receivable,
      coalesce(sum(p.payable),0) as payable,coalesce(sum(p.overdue_base),0) as overdue
    from parties p
  )
  select coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('balance',p.receivable-p.payable)
    order by p.receivable+p.payable desc) from parties p),'[]'::jsonb),
    jsonb_build_object('count',t.n,'total',t.receivable,'secondary',t.payable,
      'average',t.receivable-t.payable,'extra',t.overdue) from totals t;
$$;

create or replace function public.dashboard_operational_display(p_branch_id uuid,p_from_date date,p_to_date date)
returns table(metrics jsonb,production_months jsonb,purchases_warehouses jsonb,purchases_types jsonb)
language sql stable security invoker set search_path = ''
as $$
  with movements as materialized (
    select * from public.dashboard_stock_movement_summary(p_branch_id,p_from_date,p_to_date)
  ), production as (
    select month_key,coalesce(sum(total_value),0) as value from movements
    where movement_type='production_receipt' group by month_key
  ), purchases as (
    select max(warehouse_name_ar) as name_ar,max(warehouse_name_en) as name_en,sum(total_value) as value
    from movements where movement_type='purchase_invoice' group by warehouse_id
    having sum(total_value)>0 order by sum(total_value) desc,warehouse_id limit 8
  ), types as (
    select coalesce(warehouse_type,'other') as kind,sum(total_value) as value from movements
    where movement_type='purchase_invoice' group by coalesce(warehouse_type,'other') having sum(total_value)>0
  )
  select jsonb_build_object(
    'manufactured',coalesce((select sum(total_value) from movements where movement_type='production_receipt'),0),
    'production_count',coalesce((select sum(movement_count) from movements where movement_type='production_receipt'),0),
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
