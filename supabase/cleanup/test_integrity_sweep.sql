\pset pager off

\echo '=== K. party balances (party_balances logic) vs control accounts ==='
with movements as (
  select d.party_id as mv_party_id,
         case d.document_type when 'sales' then 1 when 'purchase_invoice' then -1 when 'purchase' then -1 else 0 end
         * greatest(coalesce((select sum(dl.line_total) from public.document_lines dl where dl.document_id = d.id),0)
                    - coalesce(d.header_discount_amount,0) + coalesce(d.tax_amount,0), 0)
         * (case when d.exchange_rate <= 0 then 1 else d.exchange_rate end) as mv_amount
  from public.documents d
  where d.status = 'posted' and d.party_id is not null
  union all
  select c.party_id,
         case c.document_type when 'payment' then 1 when 'customer_refund' then 1 when 'receipt' then -1 when 'supplier_refund' then -1 else 0 end
         * coalesce(c.amount,0) * (case when c.exchange_rate <= 0 then 1 else c.exchange_rate end)
  from public.cash_documents c where c.status='posted' and c.party_id is not null
  union all
  select r.party_id, -coalesce(r.total_amount,0) * (case when r.exchange_rate <= 0 then 1 else r.exchange_rate end)
  from public.sales_returns r where r.status='posted' and r.party_id is not null
  union all
  select r.party_id, coalesce(r.total_amount,0) * (case when r.exchange_rate <= 0 then 1 else r.exchange_rate end)
  from public.purchase_returns r where r.status='posted' and r.party_id is not null
  union all
  select jl.party_id, coalesce(jl.debit,0) - coalesce(jl.credit,0)
  from public.journal_lines jl
  join public.journals j on j.id = jl.journal_id and j.status='posted'
  where jl.account_code in ('1200','2100') and jl.party_id is not null
    and not exists (select 1 from public.sales_invoices si where si.journal_id = j.id)
    and not exists (select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
    and not exists (select 1 from public.cash_documents cd where cd.journal_id = j.id)
    and not exists (select 1 from public.sales_returns sr where sr.journal_id = j.id)
    and not exists (select 1 from public.purchase_returns pr where pr.journal_id = j.id)
), tot as (
  select mv_party_id as party_id, sum(mv_amount) as bal from movements where mv_party_id is not null group by 1
)
select p.party_type, count(*) as parties, round(sum(t.bal),2) as party_side_sum
from public.parties p join tot t on t.party_id = p.id
group by 1 order by 1;

select '1200 customers' as control, round(sum(debit-credit),2) as gl_net from public.journal_lines l
  join public.journals j on j.id=l.journal_id and j.status='posted' where l.account_code='1200'
union all
select '2100 suppliers', round(sum(debit-credit),2) from public.journal_lines l
  join public.journals j on j.id=l.journal_id and j.status='posted' where l.account_code='2100';

\echo '=== L. 1200/2100 journal lines without party attribution ==='
select l.account_code, count(*) as lines, round(sum(l.debit - l.credit),2) as net
from public.journal_lines l join public.journals j on j.id=l.journal_id and j.status='posted'
where l.account_code in ('1200','2100') and l.party_id is null
group by 1 order by 1;

\echo '=== M. invoice total vs lines + tax (diff > 0.01) ==='
select d.document_type, d.document_number, d.document_date,
       round(coalesce((select sum(dl.line_total) from public.document_lines dl where dl.document_id=d.id),0)
             - coalesce(d.header_discount_amount,0) + coalesce(d.tax_amount,0), 2) as computed
from public.documents d
where d.status='posted' and d.document_type in ('sales','purchase_invoice')
order by d.document_date desc
limit 5;

\echo '=== N. cash documents without party ==='
select document_type, count(*) as docs, round(sum(amount),2) as amount
from public.cash_documents where status='posted' and party_id is null
group by 1 order by 1;

\echo '=== O. duplicate-looking movements ==='
select source_document_id, product_id, movement_type, count(*) as n
from public.stock_movements
where source_document_id is not null
group by 1,2,3 having count(*) > 1
order by n desc limit 10;
