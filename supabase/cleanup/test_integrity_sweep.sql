\pset pager off
\echo '=== S. per-party: GL 1200/2100 lines vs party_balances replication ==='
with movements as (
  select d.party_id as pid,
         case d.document_type when 'sales' then 1 when 'purchase_invoice' then -1 when 'purchase' then -1 else 0 end
         * greatest(coalesce((select sum(dl.line_total) from public.document_lines dl where dl.document_id = d.id),0)
                    - coalesce(d.header_discount_amount,0) + coalesce(d.tax_amount,0), 0) as amt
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
), party as (
  select pid, sum(amt) as bal from movements where pid is not null group by 1
), gl as (
  select jl.party_id as pid, sum(coalesce(jl.debit,0) - coalesce(jl.credit,0)) as bal
  from public.journal_lines jl join public.journals j on j.id = jl.journal_id and j.status='posted'
  where jl.account_code in ('1200','2100') and jl.party_id is not null group by 1
)
select p.name_ar, p.party_kind,
       round(coalesce(gl.bal,0),2) as gl_balance,
       round(coalesce(party.bal,0),2) as party_balance,
       round(coalesce(gl.bal,0) - coalesce(party.bal,0),2) as diff
from public.parties p
left join party on party.pid = p.id
left join gl on gl.pid = p.id
where abs(coalesce(gl.bal,0) - coalesce(party.bal,0)) >= 0.01
order by abs(coalesce(gl.bal,0) - coalesce(party.bal,0)) desc
limit 15;

\echo '=== T. totals check ==='
select round((select sum(amt) from (
          select case d.document_type when 'sales' then 1 when 'purchase_invoice' then -1 else 0 end
          * greatest(coalesce((select sum(dl.line_total) from public.document_lines dl where dl.document_id=d.id),0)
                     - coalesce(d.header_discount_amount,0) + coalesce(d.tax_amount,0),0) as amt
          from public.documents d where d.status='posted' and d.party_id is not null) x),2) as documents_net;
