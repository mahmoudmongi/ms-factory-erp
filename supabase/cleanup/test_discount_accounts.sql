\pset pager off
\pset format aligned
select account_code,name_ar,name_en,account_type,normal_balance,is_active,allow_posting
from public.chart_of_accounts where account_code like '41%' or account_code like '49%' or account_code in ('6120','6150') order by account_code;
\echo '=== balances ==='
select a.account_code,round(sum(jl.debit-jl.credit),2) as balance,count(jl.id) as lines
from public.chart_of_accounts a left join public.journal_lines jl on jl.account_id=a.id
left join public.journals j on j.id=jl.journal_id and j.status='posted'
where a.account_code in ('4100','4110','4200','4900','4910','6120','6150')
group by a.id,a.account_code order by a.account_code;
\echo '=== sales invoice journal lines 4110/6120 ==='
select d.document_number,d.header_discount_amount,jl.account_code,jl.debit,jl.credit
from public.documents d join public.sales_invoices si on si.document_id=d.id
join public.journal_lines jl on jl.journal_id=si.journal_id
where d.status='posted' and coalesce(d.header_discount_amount,0)>0 and jl.account_code in ('4110','6120')
order by d.document_number;
\echo '=== 4110 lines all ==='
select j.journal_number,j.journal_date,j.description,jl.debit,jl.credit
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
where j.status='posted' and jl.account_code='4110' order by j.journal_date limit 50;
