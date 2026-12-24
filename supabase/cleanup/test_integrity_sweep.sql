\pset pager off
\echo '=== U. documents without lines ==='
select d.document_type, count(*) as docs,
       count(*) filter (where not exists (select 1 from public.document_lines dl where dl.document_id = d.id)) as without_lines
from public.documents d where d.status='posted'
group by 1 order by 1;

\echo '=== V. sales vs purchase document totals from lines ==='
select d.document_type, count(distinct d.id) as docs, count(dl.id) as lines,
       round(sum(dl.line_total),2) as lines_total
from public.documents d left join public.document_lines dl on dl.document_id = d.id
where d.status='posted' and d.document_type in ('sales','purchase_invoice')
group by 1;

\echo '=== W. what the sales journals carry on 1200 ==='
select round(sum(l.debit - l.credit),2) as net_1200, count(*) as lines
from public.journal_lines l join public.journals j on j.id=l.journal_id and j.status='posted'
where l.account_code='1200' and l.party_id is null;
