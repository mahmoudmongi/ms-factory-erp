\pset pager off
\echo '=== journals of MGR-PR-1/2/3 ==='
select r.return_number, j.journal_number, j.journal_date, j.status, l.account_code, l.party_id, l.debit, l.credit, l.description
from public.purchase_returns r join public.journals j on j.id = r.journal_id
join public.journal_lines l on l.journal_id = j.id
order by r.return_number, l.account_code;

\echo '=== return lines for the 170-unit set ==='
select r.return_number, r.return_date, p.name_ar, l.returned_quantity, l.unit_price, l.line_total, r.status
from public.purchase_return_lines l
join public.purchase_returns r on r.id = l.purchase_return_id
join public.products p on p.id = l.product_id
where trim(p.name_ar) in ('كارت وتكت صيني','ياقات تريكو','نسيج جنب','قميص كتان اسباني','نص لياقة')
order by p.name_ar;

\echo '=== 2100 balance per party from the three sources ==='
select party_id, source, round(sum(amount),2) as amount from (
  select d.party_id, 'documents' as source, case when d.document_type = 'purchase_invoice' then -d.total_amount else 0 end as amount
  from public.documents d where d.status='posted' and d.document_type='purchase_invoice'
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
