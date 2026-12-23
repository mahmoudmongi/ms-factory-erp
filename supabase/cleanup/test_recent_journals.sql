\pset pager off
\pset format aligned
select j.journal_number,j.journal_date,j.description,j.status,j.created_at,
       round(sum(jl.debit),2) debit,round(sum(jl.credit),2) credit
from public.journals j left join public.journal_lines jl on jl.journal_id=j.id
group by j.id order by j.created_at desc nulls last limit 30;
\echo '=== latest journal lines ==='
select j.journal_number,j.description,jl.account_code,jl.debit,jl.credit,jl.description
from public.journals j join public.journal_lines jl on jl.journal_id=j.id
where j.created_at > now()-interval '2 hours'
order by j.created_at desc,jl.account_code limit 120;
