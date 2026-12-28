-- Read-only diagnostic (part 2) for the owner report on receipt voucher notes.
-- SELECT only.

\echo 'A) all documents of Hero party'
select d.id, d.document_type, d.document_number, d.document_date, d.status,
       d.amount, d.notes, d.created_at
from public.documents d
join public.parties p on p.id = d.party_id
where p.name_ar ilike '%hero%' or p.name_en ilike '%hero%'
order by d.created_at desc
limit 30;

\echo 'B) Hero invoice SA-0002 journal link and settlement'
select d.id, d.document_number, d.document_date, d.status, d.header_discount_amount, d.tax_amount,
       si.journal_id as sales_journal_id,
       (select sum(dl.line_total) from public.document_lines dl where dl.document_id = d.id) as lines_total,
       ir.payment_status, ir.invoice_total, ir.paid_amount, ir.outstanding_amount
from public.documents d
left join public.sales_invoices si on si.document_id = d.id
left join public.invoice_register ir on ir.document_id = d.id
where d.document_number = 'SA-0002'
limit 10;

\echo 'C) journals linked to SA-0002 or mentioning it'
select j.id, j.journal_number, j.journal_date, j.status, j.reversal_of, j.description,
       jl.account_code, jl.party_id, jl.debit, jl.credit
from public.journals j
join public.journal_lines jl on jl.journal_id = j.id
where j.description ilike '%SA-0002%'
   or j.id = (select si.journal_id from public.sales_invoices si join public.documents d on d.id = si.document_id where d.document_number = 'SA-0002')
   or j.reversal_of = (select si.journal_id from public.sales_invoices si join public.documents d on d.id = si.document_id where d.document_number = 'SA-0002')
order by j.journal_date desc, j.journal_number, jl.account_code
limit 80;

\echo 'D) recently edited vouchers with party, allocations and journals'
select cd.id, cd.document_number, cd.document_type, cd.document_date, cd.amount, cd.notes,
       p.name_ar as party_name,
       (select coalesce(sum(a.allocated_amount), 0) from public.cash_document_allocations a where a.cash_document_id = cd.id) as alloc_total,
       (select string_agg(d2.document_number || ':' || a.allocated_amount || ':' || coalesce(s2.payment_status, '?'), ', ')
          from public.cash_document_allocations a
          join public.documents d2 on d2.id = a.invoice_document_id
          left join public.invoice_settlement_status s2 on s2.invoice_document_id = d2.id
         where a.cash_document_id = cd.id) as allocations
from public.cash_documents cd
left join public.parties p on p.id = cd.party_id
where cd.id in ('e4db079b-d863-434a-ab63-9e39bb58f6c2', '4bfc53da-20df-4d3a-8e3e-66b9888b2b45')
limit 10;

\echo 'E) journal lines of the two edited vouchers'
with jids as (
  select journal_id from public.cash_documents where id in ('e4db079b-d863-434a-ab63-9e39bb58f6c2', '4bfc53da-20df-4d3a-8e3e-66b9888b2b45')
  union
  select j.reversal_of from public.journals j where j.id in (
    select journal_id from public.cash_documents where id in ('e4db079b-d863-434a-ab63-9e39bb58f6c2', '4bfc53da-20df-4d3a-8e3e-66b9888b2b45'))
  union
  select j.id from public.journals j where j.reversal_of in (
    select j2.reversal_of from public.journals j2
    where j2.id in (select journal_id from public.cash_documents where id in ('e4db079b-d863-434a-ab63-9e39bb58f6c2', '4bfc53da-20df-4d3a-8e3e-66b9888b2b45'))
    and j2.reversal_of is not null)
)
select j.journal_number, j.journal_date, j.status, j.reversal_of, j.description,
       jl.account_code, jl.party_id, jl.debit, jl.credit
from public.journals j
join public.journal_lines jl on jl.journal_id = j.id
where j.id in (select journal_id from jids where journal_id is not null)
   or j.id in (select j.reversal_of from public.journals where id in (select journal_id from jids where journal_id is not null))
order by j.journal_date desc, j.journal_number, jl.account_code
limit 100;

\echo 'F) audit log since 2026-12-27 for money documents'
select created_at, action, entity_type, entity_id, before_data, after_data
from public.audit_log
where created_at >= '2026-12-27'
  and entity_type in ('cash_documents', 'journals', 'documents', 'sales_invoices')
order by created_at desc
limit 40;

\echo 'G) last 10 cash vouchers with party and settlement effect'
select cd.document_number, cd.document_type, cd.document_date, cd.amount, cd.status,
       p.name_ar as party_name,
       (select string_agg(d2.document_number || ':' || a.allocated_amount || ':' || coalesce(s2.payment_status, '?'), ', ')
          from public.cash_document_allocations a
          join public.documents d2 on d2.id = a.invoice_document_id
          left join public.invoice_settlement_status s2 on s2.invoice_document_id = d2.id
         where a.cash_document_id = cd.id) as allocations
from public.cash_documents cd
left join public.parties p on p.id = cd.party_id
order by cd.posted_at desc nulls last, cd.document_date desc
limit 10;
