\pset pager off
\pset format aligned
select document_type,document_number,left(notes,240) notes
from public.documents
where status<>'cancelled' and notes is not null and notes<>''
order by document_date desc limit 15;
select column_name,data_type from information_schema.columns
where table_schema='public' and table_name='documents' and column_name in ('notes','description','reference_number');
