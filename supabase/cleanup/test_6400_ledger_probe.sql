\pset pager off
\echo '=== receipts and receipt lines for the three products ==='
select po.document_number as purchase_order, pr.receipt_number, pr.receipt_date, pr.status,
       p.name_ar as product, prl.id as receipt_line_id, prl.received_quantity, prl.accepted_quantity,
       prl.unit_code, prl.conversion_to_base, prl.unit_cost,
       (select count(*) from public.purchase_invoice_allocations a where a.receipt_line_id = prl.id) as allocs
from public.purchase_receipts pr
join public.purchase_receipt_lines prl on prl.receipt_id = pr.id
join public.products p on p.id = prl.product_id
join public.documents po on po.id = pr.purchase_order_id
where trim(p.name_ar) in ('اكسفورد مصري','بنجالين مضلغ','قماش بسكوتة قطن تيشيرت')
order by p.name_ar, pr.receipt_date;

\echo '=== totals ==='
select (select count(*) from public.purchase_receipts) as receipts,
       (select count(*) from public.purchase_receipt_lines) as receipt_lines,
       (select count(*) from public.purchase_invoice_allocations) as allocations,
       (select count(*) from public.purchase_returns) as purchase_returns;
