\pset pager off
\pset format csv
select p.sku,p.name_ar,
  round(coalesce(sum(l.quantity_remaining),0),4) qty,
  round(coalesce(sum(l.quantity_remaining*l.unit_cost),0),2) value
from public.products p
left join public.stock_cost_layers l on l.product_id=p.id and l.quantity_remaining>0
group by p.sku,p.name_ar
order by p.name_ar,p.sku;
