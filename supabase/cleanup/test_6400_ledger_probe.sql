\pset pager off
\echo '=== allocations for the three products (no receipt join) ==='
select p.name_ar as product, d.document_number as invoice, d.document_date, d.party_id,
       a.id as allocation_id, a.quantity as alloc_qty, a.receipt_line_id,
       exists(select 1 from public.purchase_receipt_lines rl where rl.id = a.receipt_line_id) as receipt_line_exists,
       dl.id as invoice_line_id, dl.unit_price, dl.quantity as line_qty
from public.purchase_invoice_allocations a
join public.document_lines dl on dl.id = a.invoice_line_id
join public.documents d on d.id = dl.document_id
join public.products p on p.id = dl.product_id
where trim(p.name_ar) in ('اكسفورد مصري','بنجالين مضلغ','قماش بسكوتة قطن تيشيرت')
order by p.name_ar, d.document_date;

\echo '=== dangling receipt lines in allocations ==='
select count(*) as allocations,
       count(*) filter (where not exists (select 1 from public.purchase_receipt_lines rl where rl.id = a.receipt_line_id)) as dangling
from public.purchase_invoice_allocations a;

\echo '=== constraints on purchase_return_lines ==='
select conname, pg_get_constraintdef(oid) as def
from pg_constraint where conrelid = 'public.purchase_return_lines'::regclass and contype = 'f';

\echo '=== existing purchase return lines ==='
select count(*) from public.purchase_return_lines;
