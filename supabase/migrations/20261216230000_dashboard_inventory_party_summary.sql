-- Dashboard inventory/party aggregates: the dashboard used to download every
-- inventory_valuation row (twice) and every party row just to sum totals and
-- count kinds in the browser. These functions return the same numbers directly.
create or replace function public.dashboard_inventory_summary(p_branch_id uuid)
returns table(
 total_value numeric,
 item_count bigint,
 total_units numeric,
 low_stock_count bigint,
 warehouses jsonb
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare v_organization_id uuid;
begin
 if auth.uid() is null then
  raise exception 'Authentication required' using errcode = '42501';
 end if;
 if p_branch_id is null then
  raise exception 'A valid branch is required' using errcode = '22023';
 end if;
 select b.organization_id into v_organization_id from public.branches b where b.id = p_branch_id;
 if v_organization_id is null then
  raise exception 'Branch not found' using errcode = 'P0002';
 end if;

 return query
 with valuation as (
  select v.product_id, v.warehouse_id, v.warehouse_name_ar, v.warehouse_name_en,
         sum(v.quantity_on_hand)::numeric as quantity,
         sum(v.inventory_value)::numeric as value
  from public.inventory_valuation v
  where v.branch_id = p_branch_id and v.quantity_on_hand > 0
  group by v.product_id, v.warehouse_id, v.warehouse_name_ar, v.warehouse_name_en
 ),
 product_qty as (
  select v.product_id, sum(v.quantity_on_hand)::numeric as quantity
  from public.inventory_valuation v
  where v.branch_id = p_branch_id
  group by v.product_id
 ),
 low_stock as (
  select count(*)::bigint as low_count
  from public.products p
  left join product_qty q on q.product_id = p.id
  where p.organization_id = v_organization_id
    and p.is_active
    and p.reorder_level > 0
    and coalesce(q.quantity, 0) <= p.reorder_level
 ),
 warehouse_values as (
  select jsonb_agg(
   jsonb_build_object(
    'warehouse_id', warehouse_id,
    'label_ar', warehouse_name_ar,
    'label_en', warehouse_name_en,
    'value', value
   ) order by value desc
  ) as rows
  from valuation
 )
 select
  coalesce((select sum(value) from valuation), 0),
  (select count(distinct product_id) from valuation),
  coalesce((select sum(quantity_on_hand) from public.inventory_valuation where branch_id = p_branch_id), 0),
  (select low_count from low_stock),
  coalesce((select rows from warehouse_values), '[]'::jsonb);
end;
$function$;

revoke all on function public.dashboard_inventory_summary(uuid) from public, anon;
grant execute on function public.dashboard_inventory_summary(uuid) to authenticated;

create or replace function public.dashboard_party_kind_counts(p_organization_id uuid)
returns table(customers bigint, suppliers bigint)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
begin
 if auth.uid() is null then
  raise exception 'Authentication required' using errcode = '42501';
 end if;
 if p_organization_id is null
  or not exists(select 1 from public.organizations o where o.id = p_organization_id) then
  raise exception 'Organization not found' using errcode = 'P0002';
 end if;
 return query
 select
  count(*) filter (where p.party_kind in ('customer','both'))::bigint,
  count(*) filter (where p.party_kind in ('supplier','both'))::bigint
 from public.parties p
 where p.organization_id = p_organization_id;
end;
$function$;

revoke all on function public.dashboard_party_kind_counts(uuid) from public, anon;
grant execute on function public.dashboard_party_kind_counts(uuid) to authenticated;
