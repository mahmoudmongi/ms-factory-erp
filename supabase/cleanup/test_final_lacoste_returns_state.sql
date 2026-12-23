\pset pager off
\pset format aligned
select job_number,status,planned_quantity,received_quantity from public.subcontract_jobs where job_number='MGR-PO-28';
select count(*) receipts,coalesce(sum(received_quantity),0) received from public.subcontract_job_receipts where subcontract_job_id=(select id from public.subcontract_jobs where job_number='MGR-PO-28');
select count(*) operations from public.production_operations where subcontract_job_id=(select id from public.subcontract_jobs where job_number='MGR-PO-28');
select 'sales_returns' kind,count(*) rows,round(sum(total_amount),2) total from public.sales_returns
union all select 'purchase_returns',count(*),round(sum(total_amount),2) from public.purchase_returns;
select a.account_code,round(sum(jl.debit-jl.credit),2) balance
from public.journal_lines jl join public.journals j on j.id=jl.journal_id join public.chart_of_accounts a on a.id=jl.account_id
where j.status='posted' and a.account_code in ('2100','4200','4900','5100','7200') group by a.account_code order by a.account_code;
select round(sum(debit),2) debit,round(sum(credit),2) credit,round(sum(debit-credit),2) diff from public.journal_lines jl join public.journals j on j.id=jl.journal_id where j.status='posted';
