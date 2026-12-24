\pset pager off
\echo '=== purchase_return movements with no return document (mislabeled) ==='
select p.name_ar as product, w.code as warehouse, m.movement_date::date as mdate,
       m.quantity_out, m.unit_cost, m.stock_count_id is not null as from_count,
       m.journal_id is not null as has_journal, m.id
from public.stock_movements m
join public.products p on p.id = m.product_id
join public.warehouses w on w.id = m.warehouse_id
where m.movement_type = 'purchase_return' and m.purchase_return_id is null
order by p.name_ar;

\echo '=== totals by type where the movement has no source document ==='
select movement_type, count(*) as rows, round(sum(quantity_out),2) as qty_out, round(sum(quantity_in),2) as qty_in
from public.stock_movements
where source_document_id is null and purchase_return_id is null and sales_return_id is null
group by movement_type order by rows desc;

\echo '=== the stock counts behind those movements ==='
select sc.count_number, sc.count_date, sc.status, w.code as warehouse, sc.journal_id is not null as has_journal
from public.stock_counts sc join public.warehouses w on w.id = sc.warehouse_id
where sc.count_number like 'MGR-RET%'
order by sc.count_number;
