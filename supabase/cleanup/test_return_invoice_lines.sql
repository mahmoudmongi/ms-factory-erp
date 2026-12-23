\pset pager off
\pset format aligned
\echo '=== new invoice lines ==='
select d.document_number,d.document_type,d.document_date,p.name_ar party,pr.sku,pr.name_ar product,dl.quantity,dl.unit_price,dl.line_total,dl.id line_id
from public.documents d join public.document_lines dl on dl.document_id=d.id
join public.products pr on pr.id=dl.product_id left join public.parties p on p.id=d.party_id
where d.document_number in ('MGR-SI-90','MGR-SI-128','MGR-SI-98','MGR-SI-100','MGR-SI-122','MGR-PI-53','MGR-PI-92','MGR-PI-1','MGR-PI-16','MGR-PI-3','MGR-PI-59','MGR-PI-82','MGR-PI-83','MGR-PI-87')
order by d.document_number,dl.id;
\echo '=== allocations for sales return invoices ==='
select d.document_number,pr.sku,pr.name_ar,il.quantity,il.unit_price,a.id allocation_id,a.quantity allocated,a.delivery_line_id,a.unit_cost
from public.documents d join public.sales_invoice_allocations a on a.invoice_document_id=d.id
join public.document_lines il on il.id=a.invoice_line_id join public.products pr on pr.id=il.product_id
where d.document_number in ('MGR-SI-88','MGR-SI-90','MGR-SI-98','MGR-SI-100','MGR-SI-108','MGR-SI-109','MGR-SI-115','MGR-SI-117','MGR-SI-122','MGR-SI-128')
order by d.document_number,pr.sku;
\echo '=== allocations for purchase return invoices ==='
select d.document_number,pr.sku,pr.name_ar,il.quantity,il.unit_price,a.id allocation_id,a.quantity allocated,a.receipt_line_id,a.unit_cost
from public.documents d join public.purchase_invoice_allocations a on a.invoice_document_id=d.id
join public.document_lines il on il.id=a.invoice_line_id join public.products pr on pr.id=il.product_id
where d.document_number in ('MGR-PI-1','MGR-PI-3','MGR-PI-16','MGR-PI-53','MGR-PI-59','MGR-PI-82','MGR-PI-83','MGR-PI-87','MGR-PI-92')
order by d.document_number,pr.sku;
