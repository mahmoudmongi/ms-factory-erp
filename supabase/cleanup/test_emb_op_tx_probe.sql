\pset pager off
\pset format aligned
select t.id,t.transaction_type,t.quantity,t.rejected_quantity,t.transaction_date,t.warehouse_id,t.contractor_party_id,t.cost_amount,t.notes
from public.production_operation_transactions t
where t.production_operation_id=(select id from public.production_operations where subcontract_job_id=(select id from public.subcontract_jobs where job_number='MGR-PO-28') and operation_code='EMB');
\echo '=== custody ==='
select c.* from public.subcontract_operation_custody_transactions c
where c.operation_transaction_id in (
 select t.id from public.production_operation_transactions t
 where t.production_operation_id=(select id from public.production_operations where subcontract_job_id=(select id from public.subcontract_jobs where job_number='MGR-PO-28') and operation_code='EMB'));
\echo '=== op costs ==='
select id,cost_type,amount,journal_id from public.subcontract_job_costs
where production_operation_id=(select id from public.production_operations where subcontract_job_id=(select id from public.subcontract_jobs where job_number='MGR-PO-28') and operation_code='EMB');
