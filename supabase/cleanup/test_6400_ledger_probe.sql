\pset pager off
\echo '=== allocations available for the three returns ==='
select p.name_ar as product, d.document_number as invoice, d.document_date, d.party_id,
       a.id as allocation_id, a.quantity as alloc_qty,
       prl.id as receipt_line_id, prl.unit_code, prl.conversion_to_base, prl.unit_cost,
       dl.id as invoice_line_id, dl.unit_price,
       coalesce((select sum(x.returned_quantity) from public.purchase_return_lines x
                 join public.purchase_returns r on r.id = x.purchase_return_id
                 where x.purchase_invoice_allocation_id = a.id and r.status in ('draft','posted')), 0) as already_returned
from public.purchase_invoice_allocations a
join public.document_lines dl on dl.id = a.invoice_line_id
join public.documents d on d.id = dl.document_id
join public.products p on p.id = dl.product_id
join public.purchase_receipt_lines prl on prl.id = a.receipt_line_id
where trim(p.name_ar) in ('اكسفورد مصري','بنجالين مضلغ','قماش بسكوتة قطن تيشيرت')
order by p.name_ar, d.document_date;

\echo '=== existing purchase returns numbering ==='
select return_number, return_date, total_amount, status from public.purchase_returns order by return_number desc limit 5;

\echo '=== warehouses of the three movements ==='
select m.id, p.name_ar, w.code, m.quantity_out, m.unit_cost, m.unit_code, m.conversion_to_base, m.variant_id
from public.stock_movements m join public.products p on p.id=m.product_id join public.warehouses w on w.id=m.warehouse_id
where m.id in ('b516b3e3-f026-495a-8e28-25524ed0e489','b7e2c849-b922-4cfb-b201-02294b4cf5ae','59f9c4ab-3531-4e71-80cd-58e778a36c63');
