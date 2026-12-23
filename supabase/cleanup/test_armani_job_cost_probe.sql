\pset pager off
\pset format aligned
select sj.id,sj.job_number,p.sku,p.name_ar,sj.planned_quantity,sj.received_quantity,sj.manufacturing_unit_cost,sj.status,sj.created_at
from public.subcontract_jobs sj join public.products p on p.id=sj.product_id
where p.name_ar ilike '%Armani%' or p.sku ilike '%0023%' or sj.job_number ilike '%29%'
order by sj.created_at desc;
with j as (select sj.id from public.subcontract_jobs sj join public.products p on p.id=sj.product_id
 where p.name_ar ilike '%Armani%' or p.sku ilike '%0023%' order by sj.created_at desc limit 1)
select
 (select round(coalesce(sum(greatest(m.sent_quantity-m.returned_quantity,0)*m.unit_cost),0),2) from public.subcontract_job_materials m,j where m.subcontract_job_id=j.id) materials_value,
 (select round(coalesce(sum(c.amount*c.exchange_rate),0),2) from public.subcontract_job_costs c,j where c.subcontract_job_id=j.id) additional_value,
 (select round(coalesce(sum(r.accepted_quantity),0),2) from public.subcontract_job_receipts r,j where r.subcontract_job_id=j.id) accepted_qty,
 (select round(coalesce(sum(r.received_quantity),0),2) from public.subcontract_job_receipts r,j where r.subcontract_job_id=j.id) received_qty;
