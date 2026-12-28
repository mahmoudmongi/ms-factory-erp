-- Read-only diagnostic for the owner report (2026-12-28): editing notes on a
-- receipt voucher marked an unpaid invoice as settled (example: مكتب Hero).
-- SELECT only. Runs on Test through test-sql-read.yml.

\echo '== 1. parties matching hero =='
select id, party_code, name_ar, name_en, party_kind
from public.parties
where name_ar ilike '%hero%' or name_en ilike '%hero%'
limit 10;

\echo '== 2. recent posted-voucher edits (audit log) =='
select a.created_at, a.action, a.entity_id,
       p.name_ar as party_name,
       cd.document_number,
       a.before_data, a.after_data
from public.audit_log a
left join public.cash_documents cd on cd.id = a.entity_id
left join public.parties p on p.id = cd.party_id
where a.entity_type = 'cash_documents'
  and a.action in ('treasury.voucher.edited', 'treasury.voucher.header.updated')
order by a.created_at desc
limit 15;

\echo '== 3. posted vouchers whose single allocation differs from the voucher amount =='
with alloc as (
  select cash_document_id, count(*) as cnt, sum(allocated_amount) as total
  from public.cash_document_allocations
  group by cash_document_id
)
select cd.id, cd.document_number, cd.document_type, cd.document_date, cd.amount,
       a.cnt, a.total, cd.status, p.name_ar, p.name_en, a2.invoice_document_id, a2.allocated_amount
from public.cash_documents cd
join alloc a on a.cash_document_id = cd.id
left join public.parties p on p.id = cd.party_id
join public.cash_document_allocations a2 on a2.cash_document_id = cd.id
where cd.status = 'posted'
  and a.cnt = 1
  and round(a.total, 2) <> round(cd.amount, 2)
order by cd.document_date desc
limit 20;

\echo '== 4. Hero party invoices and settlement status =='
with hero as (
  select id from public.parties
  where name_ar ilike '%hero%' or name_en ilike '%hero%'
)
select d.id, d.document_number, d.document_date, d.status,
       s.invoice_total, s.paid_amount, s.returned_amount, s.outstanding_amount,
       s.payment_status, s.journal_settled_amount
from public.documents d
join hero h on h.id = d.party_id
left join public.invoice_settlement_status s on s.invoice_document_id = d.id
where d.document_type in ('sales_invoice', 'purchase_invoice')
order by d.document_date desc
limit 20;

\echo '== 5. Hero party vouchers, allocations, journals =='
with hero as (
  select id from public.parties
  where name_ar ilike '%hero%' or name_en ilike '%hero%'
)
select cd.id, cd.document_number, cd.document_type, cd.document_date, cd.amount, cd.status,
       cd.notes, cd.journal_id, cd.posted_at,
       (select coalesce(sum(a.allocated_amount), 0) from public.cash_document_allocations a
        where a.cash_document_id = cd.id) as allocated_total,
       (select count(*) from public.cash_document_allocations a
        where a.cash_document_id = cd.id) as allocation_rows
from public.cash_documents cd
join hero h on h.id = cd.party_id
order by cd.document_date desc
limit 30;

\echo '== 6. journals of Hero vouchers (including reversals and adjusted) =='
with hero as (
  select id from public.parties
  where name_ar ilike '%hero%' or name_en ilike '%hero%'
), vouchers as (
  select cd.id, cd.journal_id
  from public.cash_documents cd
  join hero h on h.id = cd.party_id
), related as (
  select j.id, j.journal_number, j.journal_date, j.description, j.status, j.reversal_of
  from public.journals j
  where j.id in (select journal_id from vouchers where journal_id is not null)
     or j.reversal_of in (select journal_id from vouchers where journal_id is not null)
     or exists (
       select 1 from public.journals orig
       join vouchers v on v.journal_id = orig.id
       where j.reversal_of = orig.reversal_of and j.reversal_of is not null
     )
)
select r.journal_number, r.journal_date, r.status, r.reversal_of, r.description,
       jl.account_code, jl.party_id, jl.debit, jl.credit
from related r
join public.journal_lines jl on jl.journal_id = r.id
where jl.account_code in ('1200', '2100', '1000')
order by r.journal_date desc, r.journal_number, jl.account_code
limit 120;

\echo '== 7. manual settlement pools for Hero (current) =='
select m.*
from private.invoice_manual_settlement_pools() m
join public.parties p on p.id = m.party_id
where p.name_ar ilike '%hero%' or p.name_en ilike '%hero%';
