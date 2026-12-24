\pset pager off
\pset format aligned
\echo '=== documents still carrying a placeholder note ==='
select d.document_type, d.document_number, d.document_date, d.status, left(d.notes,50) as note
from public.documents d
where d.notes in ('Direct sales invoice','Direct purchase invoice',
                  'Direct sales invoice (draft, no stock effect)',
                  'Direct purchase invoice (draft, no stock effect)')
order by d.document_type, d.document_date, d.document_number;

\echo '=== sample of restored notes ==='
select document_type, document_number, document_date, left(notes, 60) as note_sample
from public.documents
where document_type in ('sales_invoice','purchase_invoice')
  and notes is not null
order by document_date desc
limit 10;
