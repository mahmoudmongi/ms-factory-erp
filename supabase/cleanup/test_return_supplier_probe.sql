\pset pager off
\echo '=== purchases of the three items ==='
select p.name_ar as product, d.document_number, d.document_date, d.status,
       pt.name_ar as supplier, pt.id as party_id,
       round(sum(pil.quantity), 4) as qty, round(sum(pil.line_total), 2) as total
from public.purchase_invoice_lines pil
join public.purchase_invoices pi on pi.document_id = pil.purchase_invoice_document_id
join public.documents d on d.id = pi.document_id
join public.products p on p.id = pil.product_id
join public.parties pt on pt.id = pi.party_id
where p.name_ar in ('اكسفورد مصري','بنجالين مضلغ','قماش بسكوتة قطن تيشيرت')
group by 1,2,3,4,5,6
order by 1, 3;

\echo '=== open financial periods around 2026-12-23 ==='
select period_name, start_date, end_date, status
from public.financial_periods
where start_date <= '2026-12-23' and end_date >= '2026-12-23';

\echo '=== current 6400 balance lines for those three items ==='
select p.name_ar as product, j.journal_number, j.journal_date, j.status,
       l.account_code, l.debit, l.credit, l.description
from public.stock_movements m
join public.products p on p.id = m.product_id
join public.journals j on j.id = m.journal_id
join public.journal_lines l on l.journal_id = j.id
where m.movement_type = 'purchase_return' and m.purchase_return_id is null
  and l.account_code in ('6400','1300','1320')
order by p.name_ar, l.account_code, l.debit desc;
