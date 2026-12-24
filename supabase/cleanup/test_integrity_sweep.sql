\pset pager off
\echo '=== P. unattributed 1200/2100 lines grouped by journal family ==='
select l.account_code,
       split_part(j.journal_number,'-',1) || '-' || split_part(j.journal_number,'-',2) as family,
       count(*) as lines, round(sum(l.debit - l.credit),2) as net,
       count(*) filter (where exists (select 1 from public.documents d where d.document_number = j.journal_number)) as has_document_same_number
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status='posted'
where l.account_code in ('1200','2100') and l.party_id is null
group by 1,2 order by 3 desc limit 25;

\echo '=== Q. do those journals belong to an invoice document? ==='
select count(*) as journals,
       count(*) filter (where exists (select 1 from public.purchase_invoices pi where pi.journal_id = j.id)) as linked_purchase_invoice,
       count(*) filter (where exists (select 1 from public.sales_invoices si where si.journal_id = j.id)) as linked_sales_invoice,
       count(*) filter (where exists (select 1 from public.documents d where d.document_number = j.journal_number)) as number_matches_document
from public.journals j
where j.status='posted'
  and exists (select 1 from public.journal_lines l where l.journal_id = j.id
              and l.account_code in ('1200','2100') and l.party_id is null);

\echo '=== R. invoices whose journal_id is null ==='
select (select count(*) from public.purchase_invoices where journal_id is null) as purchase_invoices_without_journal,
       (select count(*) from public.purchase_invoices) as purchase_invoices,
       (select count(*) from public.sales_invoices where journal_id is null) as sales_invoices_without_journal,
       (select count(*) from public.sales_invoices) as sales_invoices;
