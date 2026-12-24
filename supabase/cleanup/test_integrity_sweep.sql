\pset pager off
\echo '=== fallback works: invoices without lines now carry their journal amount ==='
select d.document_number, private.document_net_amount(d.id) as amount,
       (select count(*) from public.document_lines dl where dl.document_id = d.id) as lines
from public.documents d
where d.status='posted' and d.document_type='sales_invoice'
order by d.document_date desc limit 5;

\echo '=== party_balances total per kind (function result shape) ==='
with movements as (
  select d.party_id as pid,
         case d.document_type when 'sales' then 1 when 'sales_invoice' then 1 when 'purchase_invoice' then -1 when 'purchase' then -1 else 0 end
         * private.document_net_amount(d.id) as amt
  from public.documents d where d.status='posted' and d.party_id is not null
  union all
  select c.party_id,
         case c.document_type when 'payment' then 1 when 'customer_refund' then 1 when 'receipt' then -1 when 'supplier_refund' then -1 else 0 end
         * coalesce(c.amount,0)
  from public.cash_documents c where c.status='posted' and c.party_id is not null
  union all
  select r.party_id, -coalesce(r.total_amount,0) from public.sales_returns r where r.status='posted' and r.party_id is not null
  union all
  select r.party_id, coalesce(r.total_amount,0) from public.purchase_returns r where r.status='posted' and r.party_id is not null
  union all
  select jl.party_id, coalesce(jl.debit,0) - coalesce(jl.credit,0)
  from public.journal_lines jl join public.journals j on j.id = jl.journal_id and j.status='posted'
  where jl.account_code in ('1200','2100') and jl.party_id is not null
    and not exists (select 1 from public.sales_invoices si where si.journal_id = j.id)
    and not exists (select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
    and not exists (select 1 from public.cash_documents cd where cd.journal_id = j.id)
    and not exists (select 1 from public.sales_returns sr where sr.journal_id = j.id)
    and not exists (select 1 from public.purchase_returns pr where pr.journal_id = j.id)
), tot as (select pid, sum(amt) as bal from movements where pid is not null group by 1)
select p.party_kind, count(*) as parties, round(sum(t.bal),2) as party_side_sum
from public.parties p join tot t on t.pid = p.id group by 1 order by 1;

\echo '=== control accounts ==='
select l.account_code, round(sum(l.debit-credit),2) as gl_net
from public.journal_lines l join public.journals j on j.id=l.journal_id and j.status='posted'
where l.account_code in ('1200','2100') group by 1 order by 1;
