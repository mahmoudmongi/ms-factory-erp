create index if not exists idx_stock_movements_fifo_ledger
on public.stock_movements(branch_id,warehouse_id,product_id,variant_id,movement_date,id)
include(quantity_in,quantity_out,unit_cost);

create or replace function public.inventory_fifo_aging(
  p_branch_id uuid,
  p_as_of_date date
)
returns table(
  warehouse_id uuid,
  warehouse_code text,
  warehouse_name_ar text,
  warehouse_name_en text,
  product_id uuid,
  sku text,
  product_name_ar text,
  product_name_en text,
  variant_id uuid,
  size_code text,
  color_code text,
  layer_date date,
  age_days integer,
  age_bucket text,
  quantity_remaining numeric,
  unit_cost numeric,
  inventory_value numeric,
  base_currency text
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  v_org uuid;
  v_currency text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if p_branch_id is null or p_as_of_date is null then
    raise exception 'Branch and as-of date are required' using errcode='22023';
  end if;
  select b.organization_id,o.base_currency into v_org,v_currency
  from public.branches b join public.organizations o on o.id=b.organization_id
  where b.id=p_branch_id;
  if v_org is null then raise exception 'Branch not found' using errcode='P0002'; end if;
  if not private.has_any_permission(array['inventory.view','reports.view'],p_branch_id) then
    raise exception 'Inventory FIFO report permission required' using errcode='42501';
  end if;

  return query
  with movements as (
    select sm.id,sm.branch_id,sm.warehouse_id,sm.product_id,sm.variant_id,
           sm.movement_date,sm.quantity_in,sm.quantity_out,sm.unit_cost
    from public.stock_movements sm
    where sm.organization_id=v_org and sm.branch_id=p_branch_id
      and sm.movement_date < (p_as_of_date::timestamp + interval '1 day')
  ),
  inbound_layers as (
    select m.*,
      sum(m.quantity_in) over(
        partition by m.branch_id,m.warehouse_id,m.product_id,coalesce(m.variant_id,'00000000-0000-0000-0000-000000000000'::uuid)
        order by m.movement_date,m.id rows between unbounded preceding and current row
      ) as cumulative_in
    from movements m
    where m.quantity_in>0
  ),
  outbound_totals as (
    select branch_id,warehouse_id,product_id,coalesce(variant_id,'00000000-0000-0000-0000-000000000000'::uuid) as variant_key,
           sum(quantity_out) as total_out
    from movements
    where quantity_out>0
    group by branch_id,warehouse_id,product_id,coalesce(variant_id,'00000000-0000-0000-0000-000000000000'::uuid)
  ),
  remaining_layers as (
    select l.*,
      greatest(0,l.quantity_in-greatest(0,least(l.cumulative_in,coalesce(o.total_out,0))-(l.cumulative_in-l.quantity_in))) as remaining_qty
    from inbound_layers l
    left join outbound_totals o
      on o.branch_id=l.branch_id and o.warehouse_id=l.warehouse_id and o.product_id=l.product_id
     and o.variant_key=coalesce(l.variant_id,'00000000-0000-0000-0000-000000000000'::uuid)
  )
  select w.id,w.code,w.name_ar,w.name_en,p.id,p.sku,p.name_ar,p.name_en,
    rl.variant_id,pv.size_code,pv.color_code,rl.movement_date::date,
    (p_as_of_date-rl.movement_date::date)::integer,
    case when p_as_of_date-rl.movement_date::date<=30 then '0-30'
         when p_as_of_date-rl.movement_date::date<=60 then '31-60'
         when p_as_of_date-rl.movement_date::date<=90 then '61-90'
         else '90+' end,
    rl.remaining_qty,rl.unit_cost,round(rl.remaining_qty*rl.unit_cost,2),v_currency
  from remaining_layers rl
  join public.warehouses w on w.id=rl.warehouse_id and w.branch_id=p_branch_id
  join public.products p on p.id=rl.product_id and p.organization_id=v_org
  left join public.product_variants pv on pv.id=rl.variant_id
  where rl.remaining_qty>0
  order by w.code,p.sku,rl.variant_id,rl.movement_date,rl.id;
end;
$function$;

revoke all on function public.inventory_fifo_aging(uuid,date) from public,anon;
grant execute on function public.inventory_fifo_aging(uuid,date) to authenticated;

comment on function public.inventory_fifo_aging(uuid,date) is
'FIFO inventory aging by warehouse, item, variant and receipt layer. Outbound movements consume the oldest inbound layer quantities first.';
