-- Read-only: inspect the ad-hoc opening_balance stock movement (500) and dependents (Test, no writes).
with target as (
  select sm.* from public.stock_movements sm
  join public.products p on p.id=sm.product_id
  where sm.movement_type='opening_balance' and p.sku='P-0043'
    and sm.movement_date::date='2027-01-02' and sm.journal_id is null
    and sm.quantity_in=50
), fks as (
  select conrelid::regclass::text tbl, conname, pg_get_constraintdef(oid) def
  from pg_constraint where confrelid='public.stock_movements'::regclass
)
select 'target_movements' k, coalesce((select jsonb_agg(to_jsonb(t)) from target t),'[]'::jsonb)::text v
union all
select 'fks_referencing_movements', coalesce((select jsonb_agg(jsonb_build_object('tbl',tbl,'def',def)) from fks),'[]'::jsonb)::text
union all
select 'cost_layer_columns', coalesce((select jsonb_agg(column_name order by ordinal_position) from information_schema.columns where table_schema='public' and table_name='stock_cost_layers'),'[]'::jsonb)::text
union all
select 'layers_for_product', coalesce((select jsonb_agg(to_jsonb(l)) from (select * from public.stock_cost_layers where product_id=(select product_id from target limit 1) order by created_at desc limit 10) l),'[]'::jsonb)::text;
