\pset pager off
\echo '=== 2100 components per supplier (party_balances logic) ==='
select party_id, source, round(sum(amount),2) as amount from (
  select d.party_id, 'purchase invoices' as source, -dl_net as amount
  from public.documents d
  join lateral (select coalesce(sum(case when dl.debit > 0 then dl.debit else dl.debit end),0) as dl_net from public.document_lines dl where false) z on true
  where false
  union all
  select r.party_id, 'returns', r.total_amount from public.purchase_returns r where r.status='posted'
  union all
  select l.party_id, 'manual journals', sum(l.debit - l.credit)
  from public.journal_lines l join public.journals j on j.id=l.journal_id and j.status='posted'
  where l.account_code='2100' and l.party_id is not null
    and not exists (select 1 from public.purchase_returns pr where pr.journal_id = j.id)
  group by l.party_id
) x
where party_id in ('c0b405d4-40e6-47ef-98e4-293a692a5fa9','61b4463e-52a0-42df-94af-3d1f8fa2e846','5d38bb75-36ef-483b-8797-7bcd44049268')
group by 1,2 order by 1,2;

\echo '=== reversal journals ==='
select j.journal_number, j.journal_date, j.status, l.account_code, l.party_id, l.debit, l.credit
from public.journals j join public.journal_lines l on l.journal_id = j.id
where j.journal_number like 'REV-JV-PRET%' order by j.journal_number, l.account_code;

\echo '=== the three return documents now carry their movements ==='
select r.return_number, r.return_date, p.name_ar, l.returned_quantity, l.line_total, m.id as movement_id, m.journal_id
from public.purchase_returns r
join public.purchase_return_lines l on l.purchase_return_id = r.id
join public.products p on p.id = l.product_id
left join public.stock_movements m on m.id = l.stock_movement_id
where r.return_number in ('MGR-PR-1','MGR-PR-2','MGR-PR-3') order by r.return_number;
