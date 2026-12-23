\pset pager off
\pset format aligned
select p.id,p.name_ar,p.party_kind from public.parties p
where p.name_ar ilike '%MS Factory%' or p.name_ar ilike '%شكري%' or p.name_ar ilike '%Shokry%';
select d.id,d.document_number,d.document_date,d.status,d.party_id,p.name_ar,
  coalesce((select sum(dl.line_total) from public.document_lines dl where dl.document_id=d.id),0) total,
  d.notes
from public.documents d join public.parties p on p.id=d.party_id
where d.document_type='purchase_invoice'
  and (p.name_ar ilike '%MS Factory%' or p.name_ar ilike '%شكري%' or p.name_ar ilike '%Shokry%')
order by d.document_date,d.document_number;
select p.name_ar,coalesce(sum(dl.line_total),0) total,count(distinct d.id) invoices
from public.documents d join public.parties p on p.id=d.party_id
join public.document_lines dl on dl.document_id=d.id
where d.document_type='purchase_invoice' and d.status='posted'
  and (p.name_ar ilike '%MS Factory%' or p.name_ar ilike '%شكري%' or p.name_ar ilike '%Shokry%')
group by p.name_ar;
