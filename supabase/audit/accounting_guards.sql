-- Read-only accounting guard audit. Safe on Production: SELECT statements only.
-- Run: psql "$PRODUCTION_DATABASE_URL" -f supabase/audit/accounting_guards.sql
-- Every query must return zero rows. A returned row names the record to fix.

\echo '1) posted journals that do not balance (must be empty)'
select j.journal_number, j.journal_date,
       round(coalesce(sum(l.debit), 0), 2) as debit,
       round(coalesce(sum(l.credit), 0), 2) as credit
from public.journals j
join public.journal_lines l on l.journal_id = j.id
where j.status = 'posted'
group by j.id, j.journal_number, j.journal_date
having abs(coalesce(sum(l.debit), 0) - coalesce(sum(l.credit), 0)) > 0.001
order by j.journal_date desc;

\echo '2) posted journals with no lines (must be empty)'
select j.journal_number, j.journal_date
from public.journals j
where j.status = 'posted'
  and not exists (select 1 from public.journal_lines l where l.journal_id = j.id);

\echo '3) posted journals moving 1200/2100 without a party (legacy rows allowed until fixed)'
select j.journal_number, j.journal_date, l.account_code,
       round(coalesce(l.debit, 0), 2) as debit, round(coalesce(l.credit, 0), 2) as credit
from public.journals j
join public.journal_lines l on l.journal_id = j.id
where j.status = 'posted' and l.account_code in ('1200', '2100') and l.party_id is null
order by j.journal_date desc;

\echo '4) posted invoices with no posted journal (must be empty)'
select d.document_type, d.document_number, d.document_date
from public.documents d
left join public.sales_invoices si on si.document_id = d.id and d.document_type = 'sales_invoice'
left join public.purchase_invoices pi on pi.document_id = d.id and d.document_type = 'purchase_invoice'
left join public.journals j on j.id = coalesce(si.journal_id, pi.journal_id)
where d.status = 'posted'
  and d.document_type in ('sales_invoice', 'purchase_invoice')
  and (j.id is null or j.status <> 'posted');

\echo '5) invoice journal control amount differs from the document net by more than 0.01'
with net as (
  select d.id, d.document_type, d.document_number, d.exchange_rate,
         greatest(coalesce(sum(l.line_total), 0) - coalesce(max(d.header_discount_amount), 0)
                  + coalesce(max(d.tax_amount), 0), 0) as amount
  from public.documents d
  left join public.document_lines l on l.document_id = d.id
  where d.status = 'posted' and d.document_type in ('sales_invoice', 'purchase_invoice')
  group by d.id, d.document_type, d.document_number, d.exchange_rate
), control as (
  select si.document_id, abs(coalesce(sum(l.debit - l.credit), 0)) as amount
  from public.sales_invoices si
  join public.journals j on j.id = si.journal_id and j.status = 'posted'
  join public.journal_lines l on l.journal_id = j.id and l.account_code = '1200'
  group by si.document_id
  union all
  select pi.document_id, abs(coalesce(sum(l.debit - l.credit), 0))
  from public.purchase_invoices pi
  join public.journals j on j.id = pi.journal_id and j.status = 'posted'
  join public.journal_lines l on l.journal_id = j.id and l.account_code = '2100'
  group by pi.document_id
)
select n.document_type, n.document_number, round(n.amount * coalesce(nullif(n.exchange_rate, 0), 1), 2) as document_net,
       round(c.amount, 2) as journal_control
from net n
join control c on c.document_id = n.id
where abs(n.amount * coalesce(nullif(n.exchange_rate, 0), 1) - c.amount) > 0.01;

\echo '6) voucher allocations that exceed the voucher amount or the invoice it pays'
select cd.document_number as voucher, d.document_number as invoice,
       round(sum(a.allocated_amount), 2) as allocated, round(cd.amount, 2) as voucher_amount
from public.cash_documents cd
join public.cash_document_allocations a on a.cash_document_id = cd.id
join public.documents d on d.id = a.invoice_document_id
group by cd.id, cd.document_number, d.id, d.document_number, cd.amount
having round(sum(a.allocated_amount), 2) > round(cd.amount, 2) + 0.01;

\echo '7) allocations between a voucher and an invoice of different parties'
select cd.document_number as voucher, vp.name_ar as voucher_party,
       d.document_number as invoice, ip.name_ar as invoice_party, round(a.allocated_amount, 2) as amount
from public.cash_document_allocations a
join public.cash_documents cd on cd.id = a.cash_document_id
join public.documents d on d.id = a.invoice_document_id
left join public.parties vp on vp.id = cd.party_id
left join public.parties ip on ip.id = d.party_id
where cd.party_id is distinct from d.party_id;

\echo '8) posted journals dated outside every open financial period'
select j.journal_number, j.journal_date, coalesce(j.is_closing_entry, false) as closing_entry
from public.journals j
where j.status = 'posted'
  and not coalesce(j.is_closing_entry, false)
  and not exists (
    select 1 from public.financial_periods p
    where p.organization_id = j.organization_id
      and p.status = 'open'
      and j.journal_date between p.start_date and p.end_date);

\echo '9) invoice journals whose control line belongs to another party'
select j.journal_number, d.document_number, dp.name_ar as document_party, lp.name_ar as line_party
from public.documents d
join public.sales_invoices si on si.document_id = d.id and d.document_type = 'sales_invoice'
join public.journals j on j.id = si.journal_id
join public.journal_lines l on l.journal_id = j.id and l.account_code = '1200'
left join public.parties dp on dp.id = d.party_id
left join public.parties lp on lp.id = l.party_id
where d.status = 'posted' and l.party_id is distinct from d.party_id
union all
select j.journal_number, d.document_number, dp.name_ar, lp.name_ar
from public.documents d
join public.purchase_invoices pi on pi.document_id = d.id and d.document_type = 'purchase_invoice'
join public.journals j on j.id = pi.journal_id
join public.journal_lines l on l.journal_id = j.id and l.account_code = '2100'
left join public.parties dp on dp.id = d.party_id
left join public.parties lp on lp.id = l.party_id
where d.status = 'posted' and l.party_id is distinct from d.party_id;

\echo '10) party control balances versus the ledger control accounts'
with party as (
  select '1200' as account_code, round(coalesce(sum(case when p.party_kind in ('customer','both') then b.balance else 0 end), 0), 2) as total
  from public.party_balances((select id from public.organizations order by created_at limit 1), null) b
  join public.parties p on p.id = b.party_id
  union all
  select '2100', round(coalesce(sum(case when p.party_kind in ('supplier','both','subcontractor') then b.balance else 0 end), 0), 2)
  from public.party_balances((select id from public.organizations order by created_at limit 1), null) b
  join public.parties p on p.id = b.party_id
), gl as (
  select l.account_code, round(coalesce(sum(l.debit - l.credit), 0), 2) as total
  from public.journal_lines l
  join public.journals j on j.id = l.journal_id and j.status = 'posted'
  where l.account_code in ('1200', '2100')
  group by l.account_code
)
select coalesce(gl.account_code, party.account_code) as account_code, party.total as party_total, gl.total as ledger_total,
       round(coalesce(party.total, 0) - case when coalesce(gl.account_code, '') = '2100' then -coalesce(gl.total, 0) else coalesce(gl.total, 0) end, 2) as difference
from gl full join party on party.account_code = gl.account_code;
