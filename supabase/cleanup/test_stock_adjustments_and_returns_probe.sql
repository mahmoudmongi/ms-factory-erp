\pset pager off
\pset format aligned
select p.sku,p.name_ar,sm.id,sm.quantity_in,sm.quantity_out,sm.unit_cost,
  j.journal_number,j.status,jl.account_code,jl.debit,jl.credit
from public.stock_movements sm
join public.products p on p.id=sm.product_id
left join public.journals j on j.id=sm.journal_id
left join public.journal_lines jl on jl.journal_id=j.id
where sm.movement_type='stock_count_adjustment'
order by p.sku,jl.account_code;
\echo '=== return lines ==='
select 'sales' kind,sr.return_number,p.sku,srl.accepted_quantity qty,srl.unit_cost,sr.warehouse_id
from public.sales_returns sr join public.sales_return_lines srl on srl.sales_return_id=sr.id join public.products p on p.id=srl.product_id
where sr.status='posted'
union all
select 'purchase',pr.return_number,p.sku,prl.returned_quantity,prl.unit_cost,pr.warehouse_id
from public.purchase_returns pr join public.purchase_return_lines prl on prl.purchase_return_id=pr.id join public.products p on p.id=prl.product_id
where pr.status='posted'
order by kind,return_number;
