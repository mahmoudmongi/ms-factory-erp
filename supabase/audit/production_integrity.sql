-- Read-only integrity audit. Safe to run against Production: SELECT statements only.
\echo '1) posted journals unbalanced (> 0.01)'
select j.id, j.journal_number, j.branch_id,
       round(sum(l.debit), 4) as debit_total,
       round(sum(l.credit), 4) as credit_total,
       round(sum(l.debit) - sum(l.credit), 4) as diff
from public.journals j
join public.journal_lines l on l.journal_id = j.id
where j.status = 'posted'
group by j.id, j.journal_number, j.branch_id
having abs(sum(l.debit) - sum(l.credit)) > 0.01
order by abs(sum(l.debit) - sum(l.credit)) desc
limit 50;

\echo '2) posted journals without lines'
select count(*) as posted_journals_without_lines
from public.journals j
where j.status = 'posted'
  and not exists (select 1 from public.journal_lines l where l.journal_id = j.id);

\echo '2b) details of posted journals without lines'
select j.id, j.journal_number, j.journal_date, j.branch_id, j.description, j.posted_at, j.created_by
from public.journals j
where j.status = 'posted'
  and not exists (select 1 from public.journal_lines l where l.journal_id = j.id)
order by j.journal_date;

\echo '3) posted sales invoices without journal_id'
select count(*) as posted_sales_invoices_without_journal
from public.sales_invoices si
where si.posted_at is not null
  and si.journal_id is null;

\echo '4) posted sales invoices whose journal is missing or not posted'
select count(*) as posted_sales_invoices_with_bad_journal
from public.sales_invoices si
left join public.journals j on j.id = si.journal_id
where si.posted_at is not null
  and (si.journal_id is null or j.status is distinct from 'posted');

\echo '5) posted purchase invoices without journal_id'
select count(*) as posted_purchase_invoices_without_journal
from public.purchase_invoices pi
where pi.posted_at is not null
  and pi.journal_id is null;

\echo '6) posted purchase invoices whose journal is missing or not posted'
select count(*) as posted_purchase_invoices_with_bad_journal
from public.purchase_invoices pi
left join public.journals j on j.id = pi.journal_id
where pi.posted_at is not null
  and (pi.journal_id is null or j.status is distinct from 'posted');

\echo '7) negative stock balances'
select warehouse_id, product_id, round(sum(quantity_in - quantity_out), 4) as balance
from public.stock_movements
group by warehouse_id, product_id
having sum(quantity_in - quantity_out) < -0.0001
order by balance asc
limit 50;

\echo '8) zero-quantity stock movements'
select count(*) as zero_quantity_movements
from public.stock_movements
where quantity_in = 0 and quantity_out = 0;

\echo '8b) details of zero-quantity stock movements'
select id, movement_date, movement_type, warehouse_id, product_id, source_document_id, created_by
from public.stock_movements
where quantity_in = 0 and quantity_out = 0
order by movement_date;

\echo '2c) references to the orphan zero-effect posted journals'
with orphan as (
  select id from public.journals
  where status = 'posted'
    and not exists (select 1 from public.journal_lines l where l.journal_id = public.journals.id)
)
select 'sales_invoices' as ref_table, count(*) as ref_count from public.sales_invoices where journal_id in (select id from orphan)
union all select 'purchase_invoices', count(*) from public.purchase_invoices where journal_id in (select id from orphan)
union all select 'cash_documents', count(*) from public.cash_documents where journal_id in (select id from orphan)
union all select 'sales_returns', count(*) from public.sales_returns where journal_id in (select id from orphan)
union all select 'purchase_returns', count(*) from public.purchase_returns where journal_id in (select id from orphan)
union all select 'stock_movements', count(*) from public.stock_movements where journal_id in (select id from orphan)
union all select 'production_cost_entries', count(*) from public.production_cost_entries where journal_id in (select id from orphan)
union all select 'production_receipts', count(*) from public.production_receipts where journal_id in (select id from orphan)
union all select 'subcontract_job_costs', count(*) from public.subcontract_job_costs where journal_id in (select id from orphan)
union all select 'subcontract_job_receipts', count(*) from public.subcontract_job_receipts where journal_id in (select id from orphan)
order by ref_table;

\echo '8) stock movement totals per item and movement type (read-only)'
select p.sku, p.name_ar, sm.movement_type,
       count(*) as movement_rows,
       round(sum(sm.quantity_in), 4) as qty_in,
       round(sum(sm.quantity_out), 4) as qty_out
from public.stock_movements sm
join public.products p on p.id = sm.product_id
group by p.sku, p.name_ar, sm.movement_type
order by p.name_ar, sm.movement_type;

\echo '9) stock balance per item (read-only)'
select p.sku, p.name_ar,
       round(sum(sm.quantity_in - sm.quantity_out), 4) as balance,
       count(*) as movement_rows
from public.stock_movements sm
join public.products p on p.id = sm.product_id
group by p.sku, p.name_ar
order by p.name_ar;

\echo '10) stock movements by type (read-only)'
select sm.movement_type,
       count(*) as movement_rows,
       count(distinct sm.product_id) as products,
       round(sum(sm.quantity_in), 2) as qty_in,
       round(sum(sm.quantity_out), 2) as qty_out
from public.stock_movements sm
group by sm.movement_type
order by sm.movement_type;

\echo '11) posted vs total invoices (read-only)'
select 'sales_invoice' as kind,
       count(*) filter (where si.posted_at is not null) as posted,
       count(*) as total
from public.sales_invoices si
union all
select 'purchase_invoice',
       count(*) filter (where pi.posted_at is not null),
       count(*)
from public.purchase_invoices pi;

\echo '12) document notes markers (read-only, counts only)'
select d.document_type, d.status, count(*) as documents,
       count(*) filter (where d.notes like '%استيراد Manager API2%') as manager_import_notes,
       count(*) filter (where d.notes like '%وصف المصدر%') as with_source_description
from public.documents d
group by d.document_type, d.status
order by d.document_type, d.status;

\echo '13) document note prefixes (read-only, format diagnosis)'
select left(regexp_replace(coalesce(d.notes,''),'[0-9]+','#','g'), 40) as note_prefix, count(*) as documents
from public.documents d
where d.notes is not null and btrim(d.notes) <> ''
group by 1
order by 2 desc
limit 25;

\echo '14) manager import staging coverage (read-only)'
select b.source_filename, b.source_format, b.parse_status,
       count(distinct r.document_type) as document_types,
       count(r.source_row_number) as source_rows
from private.manager_import_batches b
left join private.manager_import_source_rows r on r.batch_id = b.id
group by b.id, b.source_filename, b.source_format, b.parse_status
order by b.imported_at desc;

\echo '15) source row document types and header key sets (read-only)'
select r.document_type, r.document_subtype, count(*) as rows,
       (select string_agg(k, ',' order by k)
        from (select jsonb_object_keys(r2.raw_cells) as k
              from private.manager_import_source_rows r2
              where r2.document_type = r.document_type and r2.document_subtype = r.document_subtype
              limit 1) keys) as sample_keys
from private.manager_import_source_rows r
group by r.document_type, r.document_subtype
order by r.document_type, r.document_subtype;

\echo '16) imported document numbers and note text sample (read-only)'
select d.document_type, d.document_number, d.document_date,
       left(coalesce(d.notes,''), 70) as note_sample
from public.documents d
where d.document_type = 'sales_invoice'
order by d.document_date desc
limit 5;

\echo '17) generic direct-invoice notes (read-only)'
select d.document_type, d.status, count(*) as documents,
       count(*) filter (where d.notes like 'Direct sales invoice%') as direct_sales,
       count(*) filter (where d.notes like 'Direct purchase invoice%') as direct_purchase
from public.documents d
group by d.document_type, d.status
order by d.document_type, d.status;

\echo 'DIAG receipt notes edit (temporary, read-only)'
\ir diag_receipt_notes_edit.sql

\echo 'DIAG2 receipt notes edit (temporary, read-only)'
\ir diag_receipt_notes_edit.sql
