\pset pager off
\echo '=== documents by type: lines count and value ==='
select d.document_type, count(*) as docs,
       count(*) filter (where not exists (select 1 from public.document_lines dl where dl.document_id=d.id)) as without_lines,
       count(dl.id) as lines,
       round(sum(dl.line_total),2) as lines_total,
       round(sum(private.document_net_amount(d.id)),2) as net_amount
from public.documents d left join public.document_lines dl on dl.document_id = d.id
where d.status='posted' and d.document_type in ('sales_invoice','purchase_invoice')
group by 1 order by 1;
