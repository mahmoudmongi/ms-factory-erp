\pset pager off
\pset format aligned
\echo '=== movement rows for the 11 discrepant items ==='
select p.name_ar, sm.movement_date, sm.movement_type, w.code as wh,
       sm.quantity_in, sm.quantity_out, sm.unit_cost,
       sm.journal_id is not null as has_journal
from public.stock_movements sm
join public.products p on p.id = sm.product_id
left join public.warehouses w on w.id = sm.warehouse_id
where p.name_ar in ('تيشيرت بسكوتة نص سوستة','تيشيرت صيفي','جاكت بامب وتر بروف',
                    'جاكت بيسبول وتر بروف','جاكت جوخ','جاكت وتر بروف','قميص كتان اسباني',
                    'قميص كتان اسباني نص لياقة','كارت وتكت صيني','نسيج جنب','ياقات تريكو')
order by p.name_ar, sm.movement_date, sm.movement_type;

\echo '=== return documents and their lines ==='
select d.document_type, d.document_number, d.document_date, d.status,
       p.name_ar, dl.quantity, dl.unit_price, dl.line_total
from public.documents d
join public.document_lines dl on dl.document_id = d.id
join public.products p on p.id = dl.product_id
where d.document_type in ('sales_return','purchase_return')
order by d.document_type, d.document_number, p.name_ar;

\echo '=== stock_count_adjustment rows (all) ==='
select p.name_ar, sm.movement_date, sm.quantity_in, sm.quantity_out, sm.unit_cost,
       sm.journal_id is not null as has_journal
from public.stock_movements sm
join public.products p on p.id = sm.product_id
where sm.movement_type = 'stock_count_adjustment'
order by sm.movement_date;
