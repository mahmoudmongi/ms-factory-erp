\pset pager off
\pset format aligned
select a.account_code,a.name_ar,round(sum(jl.debit-jl.credit),2) balance
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
join public.chart_of_accounts a on a.id=jl.account_id
where j.status='posted' and a.account_code in ('1100','1110','1120','112001','112002','112003','1200','1300','1320','2100','4100','4200','4900','4910','5100','6120','6150','7200')
group by a.account_code,a.name_ar order by a.account_code;
\echo '=== Lacoste job ==='
select job_number,status,planned_quantity,received_quantity from public.subcontract_jobs where job_number='MGR-PO-28';
\echo '=== Lacoste operations ==='
select operation_code,name_ar,operation_type,status,planned_quantity from public.production_operations where subcontract_job_id=(select id from public.subcontract_jobs where job_number='MGR-PO-28');
\echo '=== journal totals ==='
select round(sum(debit),2),round(sum(credit),2),round(sum(debit-credit),2) from public.journal_lines jl join public.journals j on j.id=jl.journal_id where j.status='posted';
