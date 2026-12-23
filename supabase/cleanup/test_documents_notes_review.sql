\pset pager off
\pset format aligned
\echo '=== note formats by document type ==='
select d.document_type, d.status, count(*) as documents,
       count(*) filter (where d.notes is not null and btrim(d.notes) <> '') as with_notes,
       count(*) filter (where d.notes like '%Manager%') as manager_word,
       count(*) filter (where d.notes like '%MGR-%') as mgr_code,
       count(*) filter (where d.notes like '%استيراد%') as import_word,
       count(*) filter (where d.notes like '%|%') as pipe_separated
from public.documents d
group by d.document_type, d.status
order by d.document_type, d.status;

\echo '=== note samples per document type ==='
select * from (
  select d.document_type, d.document_number, d.document_date, left(coalesce(d.notes,''), 90) as note_sample,
         row_number() over (partition by d.document_type order by d.document_date desc) as rn
  from public.documents d
) x
where rn <= 3
order by document_type, rn;
