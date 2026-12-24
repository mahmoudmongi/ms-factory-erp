\pset pager off
\pset format aligned
\echo '=== products whose movements span more than one warehouse ==='
with s as (
  select sm.product_id, sm.warehouse_id,
         sum(sm.quantity_in) as qty_in,
         sum(sm.quantity_out) as qty_out,
         sum(sm.quantity_in - sm.quantity_out) as balance,
         sum(case when sm.movement_type = 'purchase_invoice' then sm.quantity_in else 0 end) as purchases,
         sum(case when sm.movement_type = 'sales_invoice' then sm.quantity_out else 0 end) as sales,
         sum(case when sm.movement_type like 'subcontract%' then sm.quantity_in - sm.quantity_out else 0 end) as production,
         sum(case when sm.movement_type like '%return%' then sm.quantity_in - sm.quantity_out else 0 end) as returns,
         sum(case when sm.movement_type in ('transfer_in','transfer_out') then sm.quantity_in - sm.quantity_out else 0 end) as transfers,
         sum(case when sm.movement_type = 'stock_count_adjustment' then sm.quantity_in - sm.quantity_out else 0 end) as adjustments
  from public.stock_movements sm
  group by sm.product_id, sm.warehouse_id
)
select p.sku, p.name_ar, w.code as wh, s.qty_in, s.qty_out, s.balance,
       s.purchases, s.sales, s.production, s.returns, s.transfers, s.adjustments, (select count(*) from public.stock_movements m where m.product_id=s.product_id and m.warehouse_id=s.warehouse_id) as rows
from s
join public.products p on p.id = s.product_id
join public.warehouses w on w.id = s.warehouse_id
where s.product_id in (
  select product_id from public.stock_movements group by product_id having count(distinct warehouse_id) > 1
)
order by p.name_ar, w.code;

\echo '=== warehouse inventory ==='
select id, code, name_ar, warehouse_type, is_active from public.warehouses order by code;
