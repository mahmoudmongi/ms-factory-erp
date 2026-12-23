\pset pager off
\pset format aligned
select sj.job_number,co.name_ar,co.description,co.amount,co.cost_type,co.production_operation_id,
  co.manager_source_line_key,co.manager_source_allocation_key
from public.subcontract_job_costs co join public.subcontract_jobs sj on sj.id=co.subcontract_job_id
where co.cost_type='outsourced_operation' or co.manager_source_line_key is not null
order by sj.job_number,co.cost_date limit 80;
select po.job_number,op.operation_code,op.name_ar,op.sequence_no,op.planned_quantity,op.service_notes,op.stage_unit_cost
from public.production_operations op join public.subcontract_jobs po on po.id=op.subcontract_job_id
where op.service_notes ilike '%MGR%' or op.service_notes ilike '%مرجع%' or op.service_notes ilike '%ref%'
order by po.job_number,op.sequence_no limit 80;
