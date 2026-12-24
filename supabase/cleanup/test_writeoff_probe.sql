\pset pager off
\echo '=== warehouses ==='
select code, name_ar, name_en, warehouse_type, is_active from public.warehouses order by code;

\echo '=== related accounts ==='
select account_code, name_ar, account_type, is_active, allow_posting
from public.chart_of_accounts
where account_code in ('1300','1320','1330','4900','6400','7300','2210')
order by account_code;

\echo '=== the 5 purchase-return movements ==='
select m.id, p.name_ar as product, p.product_kind, m.movement_date::date as mdate,
       m.quantity_out, m.unit_cost, w.code as warehouse,
       d.document_number, d.document_type, d.status as doc_status,
       m.purchase_return_id, r.return_number, r.status as return_status,
       m.journal_id
from public.stock_movements m
join public.products p on p.id = m.product_id
join public.warehouses w on w.id = m.warehouse_id
left join public.documents d on d.id = m.source_document_id
left join public.purchase_returns r on r.id = m.purchase_return_id
where m.movement_type = 'purchase_return'
  and p.name_ar in ('كارت وتكت صيني','ياقات تريكو','نسيج جنب','قميص كتان اسباني','قميص كتان اسباني نص لياقة')
order by p.name_ar;

\echo '=== journal lines of those movements ==='
select p.name_ar as product, j.journal_number, j.journal_date, j.status,
       l.account_code, ca.name_ar as account, l.debit, l.credit, l.description
from public.stock_movements m
join public.products p on p.id = m.product_id
join public.journals j on j.id = m.journal_id
join public.journal_lines l on l.journal_id = j.id
left join public.chart_of_accounts ca on ca.id = l.account_id
where m.movement_type = 'purchase_return'
  and p.name_ar in ('كارت وتكت صيني','ياقات تريكو','نسيج جنب','قميص كتان اسباني','قميص كتان اسباني نص لياقة')
order by p.name_ar, l.debit desc;
