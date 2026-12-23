\pset pager off
\pset format aligned
select j.journal_number,p.sku,p.name_ar,
  round(sum(sm.quantity_in),4) qty_in,round(sum(sm.quantity_out),4) qty_out,
  round(sum(sm.quantity_in-sm.quantity_out),4) net
from public.stock_movements sm
join public.products p on p.id=sm.product_id
left join public.journals j on j.id=sm.journal_id
where sm.movement_type='stock_count_adjustment'
group by j.journal_number,p.sku,p.name_ar
order by j.journal_number,p.sku;
