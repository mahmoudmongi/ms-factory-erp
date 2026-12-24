\pset pager off

\echo '=== A. closing quantity per product ==='
select coalesce(nullif(trim(p.name_ar),''), '(unnamed)') as product,
       round(sum(m.quantity_in - m.quantity_out), 4) as closing_qty
from public.stock_movements m join public.products p on p.id = m.product_id
group by 1
having abs(sum(m.quantity_in - m.quantity_out)) >= 0.0001
order by 1;

\echo '=== B. products with negative balance ==='
select coalesce(nullif(trim(p.name_ar),''),'(unnamed)') as product, w.code,
       round(sum(m.quantity_in - m.quantity_out), 4) as qty
from public.stock_movements m
join public.products p on p.id = m.product_id
join public.warehouses w on w.id = m.warehouse_id
group by 1,2 having sum(m.quantity_in - m.quantity_out) < -0.0001
order by 3;

\echo '=== C. movement type totals ==='
select movement_type, count(*) as moves,
       round(sum(quantity_in),2) as qty_in, round(sum(quantity_out),2) as qty_out,
       round(sum(quantity_in*unit_cost - quantity_out*unit_cost),2) as value_delta
from public.stock_movements group by 1 order by 1;

\echo '=== D. control account balances ==='
select l.account_code, coa.name_ar, round(sum(l.debit - l.credit), 2) as gl_net
from public.journal_lines l
join public.journals j on j.id = l.journal_id and j.status='posted'
left join public.chart_of_accounts coa on coa.id = l.account_id
where l.account_code in ('1200','2100','1300','1310','1320','1330')
group by 1,2 order by 1;

\echo '=== E. posted invoices without a journal ==='
select d.document_type, d.status, count(*) as docs
from public.documents d
where d.status = 'posted'
  and not exists (select 1 from public.journals j where j.description like '%' || d.document_number || '%')
group by 1,2 order by 1;

\echo '=== F. documents flagged for review / weak totals ==='
select document_type, status, count(*) as docs
from public.documents group by 1,2 order by 1,2;

\echo '=== G. stock movements outside any open period ==='
select count(*) as movements_outside_open_period
from public.stock_movements m
where not exists (
  select 1 from public.financial_periods fp
  where fp.organization_id = m.organization_id and fp.status='open'
    and m.movement_date::date between fp.start_date and fp.end_date);

\echo '=== H. zero-cost out movements ==='
select movement_type, count(*) as moves, round(sum(quantity_out),2) as qty
from public.stock_movements where quantity_out > 0 and unit_cost = 0 and movement_type not in ('opening_balance')
group by 1 order by 1;

\echo '=== I. returns without stock movements ==='
select 'purchase_returns' as doc, count(*) as lines_without_movement from public.purchase_return_lines where stock_movement_id is null
union all
select 'sales_returns', count(*) from public.sales_return_lines where stock_movement_id is null;

\echo '=== J. write-off and return movements detail ==='
select m.movement_date::date as d, m.movement_type, p.name_ar, m.quantity_out, m.unit_cost, m.journal_id is not null as has_journal
from public.stock_movements m join public.products p on p.id=m.product_id
where m.movement_type in ('stock_write_off','purchase_return')
order by m.movement_type, p.name_ar;
