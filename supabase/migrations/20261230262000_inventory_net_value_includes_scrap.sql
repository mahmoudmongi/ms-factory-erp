-- Keep the inventory card on the same net basis as stock_movements and the
-- owner-approved Manager figure (4,374.03 units / 505,036.33 value).
-- Positive groups are valued from FIFO layers. The scrap warehouse has five
-- write-off movements with no inbound layer (-170 units, -2,266.47); value
-- those groups at their movement cost so the dashboard does not report
-- 507,302.80 of sellable stock while the subledger and GL net to 505,036.33.

create or replace view public.inventory_valuation with (security_invoker=true) as
 with lay as (
   select l.warehouse_id,
          l.product_id,
          l.variant_id,
          sum(l.quantity_remaining * l.unit_cost) as layer_value
   from public.stock_cost_layers l
   where l.quantity_remaining > 0
   group by l.warehouse_id, l.product_id, l.variant_id
 )
 select sm.organization_id,
        sm.branch_id,
        sm.warehouse_id,
        w.code as warehouse_code,
        w.name_ar as warehouse_name_ar,
        w.name_en as warehouse_name_en,
        w.warehouse_type,
        sm.product_id,
        p.sku,
        p.name_ar as product_name_ar,
        p.name_en as product_name_en,
        p.product_kind,
        sm.variant_id,
        pv.size_code,
        pv.color_code,
        sum(sm.quantity_in) as total_in_quantity,
        sum(sm.quantity_out) as total_out_quantity,
        sum(sm.quantity_in - sm.quantity_out) as quantity_on_hand,
        round(case
                when sum(sm.quantity_in - sm.quantity_out) < 0
                  then sum((sm.quantity_in - sm.quantity_out) * sm.unit_cost)
                else coalesce(lay.layer_value, 0)
              end, 4) as inventory_value,
        case
          when sum(sm.quantity_in - sm.quantity_out) > 0
            then round(coalesce(lay.layer_value, 0) / sum(sm.quantity_in - sm.quantity_out), 6)
          else 0
        end as average_unit_cost,
        min(sm.movement_date) as first_movement_at,
        max(sm.movement_date) as last_movement_at,
        count(*) as movement_count,
        case
          when sum(sm.quantity_in - sm.quantity_out) < 0 then 'negative'
          when sum(sm.quantity_in - sm.quantity_out) = 0 then 'zero'
          when coalesce(lay.layer_value, 0) <= 0 then 'unvalued'
          else 'valued'
        end as valuation_status
 from public.stock_movements sm
 join public.warehouses w on w.id = sm.warehouse_id
 join public.products p on p.id = sm.product_id
 left join public.product_variants pv on pv.id = sm.variant_id
 left join lay on lay.warehouse_id = sm.warehouse_id
   and lay.product_id = sm.product_id
   and not lay.variant_id is distinct from sm.variant_id
 where p.product_kind <> 'service'
 group by sm.organization_id, sm.branch_id, sm.warehouse_id, w.code, w.name_ar,
          w.name_en, w.warehouse_type, sm.product_id, p.sku, p.name_ar,
          p.name_en, p.product_kind, sm.variant_id, pv.size_code, pv.color_code,
          lay.layer_value;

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
set search_path to ''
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
  from raw r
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
   (select count(distinct r.product_id) from raw r where r.quantity_on_hand>0),
   coalesce((select sum(quantity_on_hand) from raw),0),
   (select low_count from low_stock),
   coalesce((select rows from warehouse_values),'[]'::jsonb);
end
$function$;
