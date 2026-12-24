\pset pager off
\echo '=== existing imported purchase returns with lines ==='
select r.return_number, r.return_date, r.status, r.total_amount, r.currency_code, r.exchange_rate,
       r.warehouse_id, r.journal_id, r.reason, r.notes, r.purchase_invoice_document_id
from public.purchase_returns r order by r.return_number;

select r.return_number, l.returned_quantity, l.base_quantity, l.unit_code, l.conversion_to_base,
       l.unit_price, l.unit_cost, l.line_total, l.receipt_line_id, l.stock_movement_id, l.notes
from public.purchase_return_lines l join public.purchase_returns r on r.id = l.purchase_return_id
order by r.return_number;

\echo '=== invoice documents for the three ==='
select document_number, id, party_id, currency_code, exchange_rate, status
from public.documents where document_number in ('MGR-PI-1','MGR-PI-3','MGR-PI-16');
