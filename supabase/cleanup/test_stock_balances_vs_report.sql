\pset pager off
\pset format csv
select p.sku,p.name_ar,
  coalesce(sum(sm.quantity_in-sm.quantity_out),0) qty,
  coalesce(sum(case when sm.quantity_in>0 then sm.quantity_in*sm.unit_cost else 0 end),0) in_value,
  coalesce(sum(case when sm.quantity_out>0 then sm.quantity_out*sm.unit_cost else 0 end),0) out_value
from public.products p
left join public.stock_movements sm on sm.product_id=p.id
group by p.sku,p.name_ar
order by p.name_ar,p.sku;
