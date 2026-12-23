\pset pager off
\pset format aligned
\echo '=== movement breakdown for discrepant items ==='
select p.sku,p.name_ar,sm.movement_type,count(*) rows,sum(sm.quantity_in) qty_in,sum(sm.quantity_out) qty_out
from public.stock_movements sm join public.products p on p.id=sm.product_id
where p.sku in ('MGR-0002','MGR-0003','MGR-0004')
group by p.sku,p.name_ar,sm.movement_type order by p.sku,sm.movement_type;
\echo '=== sales invoice lines vs stock out for discrepant items ==='
select p.sku,d.document_number,d.document_date,round(sum(dl.quantity),4) invoice_qty,
  (select round(coalesce(sum(sm.quantity_out),0),4) from public.stock_movements sm
    where sm.source_document_id=d.id and sm.product_id=p.id and sm.movement_type='sales_invoice') stock_out
from public.documents d
join public.document_lines dl on dl.document_id=d.id
join public.products p on p.id=dl.product_id
where d.document_type='sales_invoice' and d.status='posted' and p.sku in ('MGR-0002','MGR-0003','MGR-0004')
group by p.sku,d.id,d.document_number,d.document_date
having round(sum(dl.quantity),4)<>round((select coalesce(sum(sm.quantity_out),0) from public.stock_movements sm
    where sm.source_document_id=d.id and sm.product_id=p.id and sm.movement_type='sales_invoice'),4)
order by p.sku,d.document_number;
\echo '=== sales invoice line detail for mismatches ==='
select p.sku,d.document_number,dl.quantity,dl.unit_price,dl.line_total,dl.id
from public.documents d join public.document_lines dl on dl.document_id=d.id join public.products p on p.id=dl.product_id
where d.document_type='sales_invoice' and d.status='posted' and p.sku in ('MGR-0002','MGR-0003','MGR-0004')
order by p.sku,d.document_number,dl.id;
