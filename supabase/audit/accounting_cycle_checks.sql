-- Read-only accounting-cycle audit. SELECT statements only; safe on Test and Production.
-- Run with: psql "$DATABASE_URL" -f supabase/audit/accounting_cycle_checks.sql
-- Every section returns rows only when something needs attention.

\echo '1) posted journals that do not balance (> 0.01)'
select j.id, j.journal_number, j.branch_id,
       round(sum(l.debit), 4) as debit_total,
       round(sum(l.credit), 4) as credit_total,
       round(sum(l.debit) - sum(l.credit), 4) as diff
from public.journals j
join public.journal_lines l on l.journal_id = j.id
where j.status = 'posted'
group by j.id, j.journal_number, j.branch_id
having abs(sum(l.debit) - sum(l.credit)) > 0.01
order by abs(sum(l.debit) - sum(l.credit)) desc
limit 50;

\echo '2) posted invoices whose journal is missing or not posted'
select 'sales' as kind, si.document_id, si.journal_id
from public.sales_invoices si
left join public.journals j on j.id = si.journal_id
where si.journal_id is null or j.status is distinct from 'posted'
union all
select 'purchase' as kind, pi.document_id, pi.journal_id
from public.purchase_invoices pi
left join public.journals j on j.id = pi.journal_id
where pi.journal_id is null or j.status is distinct from 'posted';

\echo '3) posted sales returns with no linked stock movement'
select r.id, r.return_number, r.return_date, r.total_amount, r.journal_id
from public.sales_returns r
where r.status = 'posted'
  and not exists (
    select 1 from public.stock_movements sm where sm.sales_return_id = r.id
  )
order by r.return_date;

\echo '4) posted purchase returns with no linked stock movement'
select r.id, r.return_number, r.return_date, r.total_amount, r.journal_id
from public.purchase_returns r
where r.status = 'posted'
  and not exists (
    select 1 from public.stock_movements sm where sm.purchase_return_id = r.id
  )
order by r.return_date;

\echo '5) inventory GL vs FIFO layers (per organization)'
select o.id as organization_id,
       o.name_ar,
       coalesce(gl.balance, 0) as gl_inventory_1300_1330,
       coalesce(fifo.value, 0) as fifo_layers_value,
       round(coalesce(gl.balance, 0) - coalesce(fifo.value, 0), 2) as diff,
       abs(coalesce(gl.balance, 0) - coalesce(fifo.value, 0)) <= 0.05 as within_tolerance,
       coalesce(wip.balance, 0) as wip_1310
from public.organizations o
left join lateral (
  select sum(l.debit - l.credit) as balance
  from public.journal_lines l
  join public.journals j on j.id = l.journal_id and j.status = 'posted'
  join public.chart_of_accounts a on a.id = l.account_id
  where a.organization_id = o.id
    and a.account_code in ('1300','1320','1330')
) gl on true
left join lateral (
  -- Rebuilt layers can have source_movement_id = NULL, so value them by
  -- their own organization_id instead of joining stock_movements.
  select sum(l.quantity_remaining * l.unit_cost) as value
  from public.stock_cost_layers l
  where l.organization_id = o.id
) fifo on true
left join lateral (
  select sum(l.debit - l.credit) as balance
  from public.journal_lines l
  join public.journals j on j.id = l.journal_id and j.status = 'posted'
  join public.chart_of_accounts a on a.id = l.account_id
  where a.organization_id = o.id and a.account_code = '1310'
) wip on true;

\echo '6) cash-flow counterparty accounts still unclassified'
select distinct a.account_code, a.name_ar
from public.journals j
join public.journal_lines cl on cl.journal_id = j.id and cl.debit <> cl.credit
join public.journal_lines l on l.journal_id = j.id
join public.chart_of_accounts a on a.id = l.account_id
where j.status = 'posted'
  and a.cash_flow_category = 'unclassified'
  and exists (
    select 1 from public.journal_lines cash_line
    join public.chart_of_accounts ca on ca.id = cash_line.account_id
    where cash_line.journal_id = j.id
      and (ca.account_code in ('1100','1110') or ca.account_code like '1120%')
  )
order by a.account_code;

\echo '7) current date covered by more than one open financial period'
select organization_id, current_date as day, count(*) as open_periods
from public.financial_periods
where status = 'open'
  and current_date between start_date and end_date
group by organization_id
having count(*) > 1;

\echo '8) products with negative on-hand quantity per warehouse'
select sm.organization_id, sm.branch_id, sm.warehouse_id,
       sm.product_id, sm.variant_id,
       round(sum(sm.quantity_in - sm.quantity_out), 4) as on_hand
from public.stock_movements sm
group by sm.organization_id, sm.branch_id, sm.warehouse_id, sm.product_id, sm.variant_id
having sum(sm.quantity_in - sm.quantity_out) < -0.0001
order by on_hand;

\echo '9) posted returns with no journal'
select 'sales' as kind, r.id, r.return_number
from public.sales_returns r
where r.status = 'posted' and r.journal_id is null
union all
select 'purchase' as kind, r.id, r.return_number
from public.purchase_returns r
where r.status = 'posted' and r.journal_id is null;

\echo '10) posted journals with no journal.posted audit row'
select j.id, j.journal_number, j.journal_date, j.created_by
from public.journals j
where j.status = 'posted'
  and not exists (
    select 1 from public.audit_log a
    where a.entity_type = 'journals'
      and a.entity_id = j.id
      and a.action = 'journal.posted'
  )
order by j.journal_date;

\echo '11) posted invoices whose VAT lines differ from documents.tax_amount by > 0.01'
with sales_vat as (
  select si.document_id, d.tax_amount,
         coalesce(sum(case when jl.account_code = '2200' then jl.credit - jl.debit else 0 end), 0) as vat_lines
  from public.sales_invoices si
  join public.documents d on d.id = si.document_id
  join public.journals j on j.id = si.journal_id and j.status = 'posted'
  left join public.journal_lines jl on jl.journal_id = j.id
  where coalesce(d.tax_amount, 0) <> 0
  group by si.document_id, d.tax_amount
),
purchase_vat as (
  select pi.document_id, d.tax_amount,
         coalesce(sum(case when jl.account_code = '1210' then jl.debit - jl.credit else 0 end), 0) as vat_lines
  from public.purchase_invoices pi
  join public.documents d on d.id = pi.document_id
  join public.journals j on j.id = pi.journal_id and j.status = 'posted'
  left join public.journal_lines jl on jl.journal_id = j.id
  where coalesce(d.tax_amount, 0) <> 0
  group by pi.document_id, d.tax_amount
)
select 'sales' as kind, document_id, tax_amount, vat_lines,
       round(vat_lines - tax_amount, 2) as diff
from sales_vat
where abs(vat_lines - tax_amount) > 0.01
union all
select 'purchase' as kind, document_id, tax_amount, vat_lines,
       round(vat_lines - tax_amount, 2) as diff
from purchase_vat
where abs(vat_lines - tax_amount) > 0.01;
