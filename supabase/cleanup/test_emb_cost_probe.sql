\pset pager off
\pset format aligned
select j.journal_number,j.description,jl.account_code,jl.debit,jl.credit,jl.description
from public.journals j join public.journal_lines jl on jl.journal_id=j.id
where j.journal_number='MF-584E12F185F741' order by jl.account_code;
\echo '=== operations ==='
select id,operation_code,name_ar,operation_type,status,planned_quantity,stage_unit_cost,stage_discount,stage_currency_code
from public.production_operations where subcontract_job_id=(select id from public.subcontract_jobs where job_number='MGR-PO-28');
\echo '=== subcontract costs ==='
select * from public.subcontract_job_costs where subcontract_job_id=(select id from public.subcontract_jobs where job_number='MGR-PO-28');
\echo '=== production cost entries ==='
select * from public.production_cost_entries where subcontract_job_id=(select id from public.subcontract_jobs where job_number='MGR-PO-28');
