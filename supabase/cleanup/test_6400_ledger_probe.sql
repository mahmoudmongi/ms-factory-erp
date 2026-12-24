\pset pager off
\echo '=== manual 2100 journals per supplier (JV-PRET and its reversal must cancel) ==='
select party_id, round(sum(debit - credit), 2) as net, count(*) as lines
from public.journal_lines l
join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code = '2100'
  and l.party_id in ('c0b405d4-40e6-47ef-98e4-293a692a5fa9','61b4463e-52a0-42df-94af-3d1f8fa2e846','5d38bb75-36ef-483b-8797-7bcd44049268')
  and not exists (select 1 from public.purchase_returns pr where pr.journal_id = j.id)
group by 1 order by 1;

\echo '=== returns counted for the same suppliers ==='
select party_id, return_number, total_amount, status
from public.purchase_returns
where party_id in ('c0b405d4-40e6-47ef-98e4-293a692a5fa9','61b4463e-52a0-42df-94af-3d1f8fa2e846','5d38bb75-36ef-483b-8797-7bcd44049268')
order by party_id, return_number;

\echo '=== reversal journals ==='
select j.journal_number, l.account_code, l.party_id, l.debit, l.credit
from public.journals j join public.journal_lines l on l.journal_id = j.id
where j.journal_number like 'REV-JV-PRET%' order by j.journal_number, l.account_code;

\echo '=== documents carrying movements ==='
select r.return_number, p.name_ar, l.returned_quantity, l.line_total, m.id as movement_id, m.journal_id
from public.purchase_returns r
join public.purchase_return_lines l on l.purchase_return_id = r.id
join public.products p on p.id = l.product_id
left join public.stock_movements m on m.id = l.stock_movement_id
where r.return_number in ('MGR-PR-1','MGR-PR-2','MGR-PR-3') order by r.return_number;
