\pset pager off
\pset format aligned
\echo '=== 1. negative warehouse balances ==='
select count(*) as negative_rows
from (
  select p.id, sm.warehouse_id
  from public.stock_movements sm join public.products p on p.id = sm.product_id
  group by p.id, sm.warehouse_id
  having sum(sm.quantity_in - sm.quantity_out) < -0.0001
) x;

\echo '=== 2. layer quantity vs movement balance per product and warehouse ==='
select p.sku, p.name_ar, w.code as warehouse,
       round(coalesce(m.qty, 0), 4) as movement_qty,
       round(coalesce(l.qty, 0), 4) as layer_qty
from (select product_id, warehouse_id, sum(quantity_in - quantity_out) as qty
      from public.stock_movements group by product_id, warehouse_id) m
join public.products p on p.id = m.product_id
join public.warehouses w on w.id = m.warehouse_id
left join (select product_id, warehouse_id, sum(quantity_remaining) as qty
           from public.stock_cost_layers group by product_id, warehouse_id) l
       on l.product_id = m.product_id and l.warehouse_id = m.warehouse_id
where m.qty > 0.0001 and abs(m.qty - coalesce(l.qty, 0)) > 0.0001
order by p.sku;

\echo '=== 3. totals ==='
select round(sum(quantity_remaining), 4) as layer_qty,
       round(sum(quantity_remaining * unit_cost), 2) as layer_value,
       count(*) as layers,
       min(layer_date)::date as oldest_layer,
       max(layer_date)::date as newest_layer
from public.stock_cost_layers;

\echo '=== 4. aging buckets (same rule as inventory_fifo_aging) ==='
select case when current_date - layer_date::date <= 30 then '0-30'
            when current_date - layer_date::date <= 60 then '31-60'
            when current_date - layer_date::date <= 90 then '61-90'
            else '90+' end as age_bucket,
       count(*) as layers,
       round(sum(quantity_remaining), 2) as qty,
       round(sum(quantity_remaining * unit_cost), 2) as value
from public.stock_cost_layers
where quantity_remaining > 0
group by 1
order by 1;

\echo '=== 5. document notes ==='
select count(*) filter (where notes is null) as without_note,
       count(*) filter (where notes in ('Direct sales invoice','Direct purchase invoice',
         'Direct sales invoice (draft, no stock effect)',
         'Direct purchase invoice (draft, no stock effect)')) as placeholder,
       count(*) as total
from public.documents
where document_type in ('sales_invoice','purchase_invoice');

\echo '=== 6. earliest restored notes ==='
select document_type, document_number, document_date, left(notes, 45) as note
from public.documents
where document_type in ('sales_invoice','purchase_invoice') and notes is not null
order by document_date
limit 6;
