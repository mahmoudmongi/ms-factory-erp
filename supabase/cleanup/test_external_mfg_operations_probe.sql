\pset pager off
\pset format aligned
with c as (select id,name_ar from public.parties where name_ar ilike '%MS Factory%' or name_ar ilike '%شكري%')
select po.id,po.operation_code,po.name_ar,po.production_order_id,po.subcontract_job_id,c.name_ar contractor,
  po.planned_quantity,po.completed_quantity,po.status,po.stage_unit_cost,po.stage_discount
from public.production_operations po join c on c.id=po.contractor_party_id
order by po.created_at;
with c as (select id,name_ar from public.parties where name_ar ilike '%MS Factory%' or name_ar ilike '%شكري%')
select t.production_operation_id,c.name_ar contractor,t.transaction_type,t.quantity,t.rejected_quantity,t.cost_amount,t.currency_code,t.exchange_rate,t.transaction_date,t.notes
from public.production_operation_transactions t join c on c.id=t.contractor_party_id
order by t.transaction_date,t.id;
with c as (select id,name_ar from public.parties where name_ar ilike '%MS Factory%' or name_ar ilike '%شكري%')
select sj.id,sj.job_number,c.name_ar contractor,sj.planned_quantity,sj.received_quantity,sj.status,
 (select round(coalesce(sum(co.amount*co.exchange_rate),0),2) from public.subcontract_job_costs co where co.subcontract_job_id=sj.id) costs
from public.subcontract_jobs sj join c on c.id=sj.subcontractor_id order by sj.created_at;
