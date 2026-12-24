\pset pager off
\echo '=== receipts and receipt lines for the three invoices ==='
select d.document_number as invoice, r.document_number as receipt, d2.document_date as receipt_date,
       p.name_ar as product, prl.id as receipt_line_id, prl.received_quantity, prl.accepted_quantity,
       prl.unit_code, prl.conversion_to_base, prl.unit_cost,
       (select count(*) from public.purchase_invoice_allocations a where a.receipt_line_id = prl.id) as allocs
from public.purchase_receipts pr
join public.documents r on r.id = pr.document_id
join public.purchase_receipt_lines prl on prl.receipt_id = pr.document_id
join public.products p on p.id = prl.product_id
join public.documents d2 on d2.id = pr.purchase_order_document_id
left join public.documents d on d.id = pr.purchase_order_document_id
where p.name_ar in ('اكسفورد مصري','بنجالين مضلغ','قماش بسكوتة قطن تيشيرت')
order by p.name_ar;

\echo '=== how many receipts exist at all ==='
select count(*) as receipts, (select count(*) from public.purchase_receipt_lines) as receipt_lines,
       (select count(*) from public.purchase_invoice_allocations) as allocations
from public.purchase_receipts;
