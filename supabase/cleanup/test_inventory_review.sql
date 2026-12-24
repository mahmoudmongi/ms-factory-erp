-- 1) Reverse the 1310 rounding entry: Manager's own analysis file values
--    Armani WIP at 17,606.28 and total inventory at 522,718.21, which is what
--    the books held (17,606.2761) before the 0.0061 correction.
-- 2) Print the full inventory review dataset for comparison with Manager.

\pset pager off

begin;

do $$
declare
  v_curr numeric;
  v_org uuid;
  v_branch uuid;
  v_journal uuid;
begin
  if not exists (select 1 from public.journals where journal_number = 'MGR-ADJ-ROUNDING-1310') then
    raise notice 'rounding journal absent, nothing to reverse';
    return;
  end if;
  if exists (select 1 from public.journals where journal_number = 'MGR-ADJ-ROUNDING-1310-REV') then
    raise notice 'already reversed';
    return;
  end if;

  select round(sum(l.debit - l.credit), 4) into v_curr
  from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
  where l.account_code = '1310';
  if v_curr <> 17606.2700 then
    raise exception 'Expected 1310 = 17606.27, found %', v_curr;
  end if;

  select organization_id, branch_id into v_org, v_branch
  from public.journals where journal_number = 'MGR-ADJ-ROUNDING-1310';

  insert into public.journals(organization_id, branch_id, journal_number, journal_date, description, status)
  select organization_id, branch_id, 'MGR-ADJ-ROUNDING-1310-REV', journal_date,
         'عكس قيد التقريب: قيمة مسودة أمر التصنيع في Manager هي 17,606.28 وليس 17,606.27', 'draft'
  from public.journals where journal_number = 'MGR-ADJ-ROUNDING-1310'
  returning id into v_journal;

  insert into public.journal_lines(journal_id, account_code, account_id, description, debit, credit, currency_code, exchange_rate)
  select v_journal, '1310', (select id from public.chart_of_accounts where organization_id = v_org and account_code = '1310'), 'عكس قيد التقريب', 0.0061, 0, 'EGP', 1
  union all
  select v_journal, '3900', (select id from public.chart_of_accounts where organization_id = v_org and account_code = '3900'), 'عكس قيد التقريب', 0, 0.0061, 'EGP', 1;

  update public.journals set status = 'posted', posted_at = now() where id = v_journal;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_org, v_branch, null, 'accounting.rounding_reversal', 'journals', v_journal,
          jsonb_build_object('1310', v_curr), jsonb_build_object('1310', 17606.2761, 'reason', 'Manager values WIP at 17606.28'));
end $$;

commit;

\echo '=== inventory control accounts ==='
select l.account_code, round(sum(l.debit - l.credit), 4) as net
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code in ('1300','1310','1320','3900') group by 1 order by 1;

\echo '=== movement types in use ==='
select movement_type, count(*) as rows,
       round(sum(quantity_in), 4) as qty_in, round(sum(quantity_out), 4) as qty_out,
       count(*) filter (where quantity_out > 0 and unit_cost = 0) as zero_cost_out
from public.stock_movements group by 1 order by 1;

\echo '=== per product: quantities by type, layers and value ==='
with mv as (
  select p.name_ar,
    round(sum(m.quantity_in), 4) as qty_in,
    round(sum(m.quantity_out), 4) as qty_out,
    round(sum(case when m.movement_type in ('purchase_invoice','purchase') then m.quantity_in else 0 end), 4) as purch,
    round(sum(case when m.movement_type in ('sales_invoice','sales') then m.quantity_out else 0 end), 4) as sales,
    round(sum(case when m.movement_type = 'purchase_return' then m.quantity_out else 0 end), 4) as pret,
    round(sum(case when m.movement_type = 'sales_return' then m.quantity_in else 0 end), 4) as sret,
    round(sum(case when m.movement_type = 'stock_write_off' then m.quantity_out else 0 end), 4) as wo,
    round(sum(case when m.movement_type = 'stock_count_adjustment' then m.quantity_in - m.quantity_out else 0 end), 4) as cnt,
    round(sum(case when m.movement_type not in ('purchase_invoice','purchase','sales_invoice','sales','purchase_return','sales_return','stock_write_off','stock_count_adjustment') then m.quantity_in - m.quantity_out else 0 end), 4) as other
  from public.stock_movements m join public.products p on p.id = m.product_id
  group by 1
), lay as (
  select p.name_ar, round(sum(l.quantity_remaining), 4) as layer_qty,
         round(sum(l.quantity_remaining * l.unit_cost), 2) as value
  from public.stock_cost_layers l join public.products p on p.id = l.product_id
  group by 1
)
select mv.name_ar, mv.purch, mv.pret, mv.other as prod_net, mv.wo, -mv.sales as sales,
       mv.sret, mv.cnt, mv.qty_in - mv.qty_out as qty_balance,
       coalesce(lay.layer_qty, 0) as layer_qty, coalesce(lay.value, 0) as value
from mv left join lay on lay.name_ar = mv.name_ar
order by 1;

\echo '=== totals ==='
with mv as (select product_id, sum(quantity_in) - sum(quantity_out) as q from public.stock_movements group by 1),
     lay as (select product_id, sum(quantity_remaining * unit_cost) as v, sum(quantity_remaining) as q from public.stock_cost_layers group by 1)
select round(sum(mv.q), 2) as total_qty, round(sum(lay.v), 2) as total_value_layers, round(sum(lay.q), 2) as layer_qty
from mv left join lay on lay.product_id = mv.product_id;

\echo '=== anomalies ==='
select 'negative_balance' as check_name, count(*) as rows from (
  select product_id from public.stock_movements group by 1 having sum(quantity_in) - sum(quantity_out) < -0.0001) a
union all
select 'layer_qty_differs_from_movements', count(*) from (
  select m.product_id from public.stock_movements m group by 1
  having abs((sum(m.quantity_in) - sum(m.quantity_out)) - coalesce((select sum(l.quantity_remaining) from public.stock_cost_layers l where l.product_id = m.product_id), 0)) > 0.001) b
union all
select 'value_without_qty', count(*) from (
  select product_id from public.stock_cost_layers group by 1
  having abs(sum(quantity_remaining)) < 0.001 and abs(sum(quantity_remaining * unit_cost)) > 0.01) c
union all
select 'qty_without_value', count(*) from (
  select m.product_id from public.stock_movements m group by 1
  having sum(m.quantity_in) - sum(m.quantity_out) > 0.001
     and coalesce((select sum(l.quantity_remaining * l.unit_cost) from public.stock_cost_layers l where l.product_id = m.product_id), 0) < 0.01) d
union all
select 'zero_cost_receipts', count(*) from public.stock_movements where quantity_in > 0 and unit_cost = 0
union all
select 'sales_without_purchases', count(*) from (
  select m.product_id from public.stock_movements m group by 1
  having sum(case when m.movement_type in ('purchase_invoice','purchase') then m.quantity_in else 0 end) = 0
     and sum(case when m.movement_type in ('sales_invoice','sales') then m.quantity_out else 0 end) > 0) e
union all
select 'duplicate_product_names', count(*) from (
  select name_ar from public.products group by 1 having count(*) > 1) f;
