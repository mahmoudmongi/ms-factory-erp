\pset pager off
\pset format aligned
\echo '=== per item balance and movement types ==='
select p.sku, p.name_ar,
       round(sum(sm.quantity_in - sm.quantity_out), 4) as balance,
       round(sum(case when sm.movement_type in ('purchase_invoice','purchase') then sm.quantity_in - sm.quantity_out else 0 end), 4) as purchases,
       round(sum(case when sm.movement_type in ('purchase_return','purchase_return_out') then sm.quantity_in - sm.quantity_out else 0 end), 4) as debit_notes,
       round(sum(case when sm.movement_type in ('subcontract_sent','production_issue','production_out') then sm.quantity_in - sm.quantity_out else 0 end), 4) as production_out,
       round(sum(case when sm.movement_type in ('subcontract_receipt','production_in','production_receipt') then sm.quantity_in - sm.quantity_out else 0 end), 4) as production_in,
       round(sum(case when sm.movement_type in ('sales_invoice','sales_out') then sm.quantity_in - sm.quantity_out else 0 end), 4) as sales,
       round(sum(case when sm.movement_type in ('sales_return','sales_return_in') then sm.quantity_in - sm.quantity_out else 0 end), 4) as credit_notes,
       round(sum(case when sm.movement_type in ('stock_count_adjustment','adjustment_in','adjustment_out','opening_balance') then sm.quantity_in - sm.quantity_out else 0 end), 4) as adjustments
from public.products p
left join public.stock_movements sm on sm.product_id = p.id
where p.product_kind <> 'service'
group by p.sku, p.name_ar
order by p.name_ar;

\echo '=== movement totals by type ==='
select movement_type, count(*) as rows, round(sum(quantity_in), 2) as qty_in, round(sum(quantity_out), 2) as qty_out
from public.stock_movements
group by movement_type
order by movement_type;

\echo '=== cost layers vs movements ==='
select round(sum(quantity_remaining), 4) as layer_qty, round(sum(quantity_remaining * unit_cost), 2) as layer_value
from public.stock_cost_layers;
select round(sum(quantity_in - quantity_out), 4) as movement_qty
from public.stock_movements;
