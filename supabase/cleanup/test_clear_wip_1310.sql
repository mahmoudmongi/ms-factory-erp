-- Order 29 was never executed, so no work in progress exists. The 17,606.28
-- sitting in 1310 came from a single line of MGR-ADJ-MANAGER-FINAL ("قيمة مسودة
-- PO-29 تحت التشغيل") with no stock movement and no quantity behind it; left in
-- place it would stay stranded once a real production order posts.
-- Clear it against retained earnings so the income statement keeps matching
-- Manager (570,908.49) and the balance sheet stays balanced.

\pset pager off

\echo '=== before ==='
select l.account_code, round(sum(l.debit - l.credit), 4) as net
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code in ('1300','1310','1320','3200','3900') group by 1 order by 1;

begin;

do $$
declare
  v_wip numeric;
  v_layers numeric;
  v_org uuid;
  v_branch uuid;
  v_date date;
  v_journal uuid;
begin
  select round(sum(l.debit - l.credit), 4) into v_wip
  from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
  where l.account_code = '1310';

  if v_wip < 17606.27 or v_wip > 17606.29 then
    raise exception 'Expected 1310 near 17606.28, found %', v_wip;
  end if;
  if exists (select 1 from public.journals where journal_number = 'MGR-ADJ-WIP-1310-CLEAR') then
    raise exception 'Clearing journal already exists';
  end if;
  if exists (select 1 from public.production_orders po where po.status not in ('completed','cancelled')) then
    raise notice 'note: an open production order exists, review whether real WIP should remain';
  end if;

  select organization_id, branch_id, journal_date into v_org, v_branch, v_date
  from public.journals where journal_number = 'MGR-ADJ-MANAGER-FINAL';

  insert into public.journals(organization_id, branch_id, journal_number, journal_date, description, status)
  values (v_org, v_branch, 'MGR-ADJ-WIP-1310-CLEAR', v_date,
          'إلغاء قيمة مسودة PO-29 من 1310: الأمر لم يُنفذ ولا توجد كمية أو حركة مخزنية وراء المبلغ', 'draft')
  returning id into v_journal;

  insert into public.journal_lines(journal_id, account_code, account_id, description, debit, credit, currency_code, exchange_rate)
  select v_journal, '3200', (select id from public.chart_of_accounts where organization_id = v_org and account_code = '3200'),
         'تسوية قيمة مسودة PO-29 غير المنفذة', v_wip, 0, 'EGP', 1
  union all
  select v_journal, '1310', (select id from public.chart_of_accounts where organization_id = v_org and account_code = '1310'),
         'إلغاء قيمة مسودة PO-29 غير المنفذة', 0, v_wip, 'EGP', 1;

  update public.journals set status = 'posted', posted_at = now() where id = v_journal;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_org, v_branch, null, 'accounting.wip_clearing', 'journals', v_journal,
          jsonb_build_object('1310', v_wip), jsonb_build_object('1310', 0, 'offset', '3200', 'reason', 'PO-29 never executed'));

  select round(sum(quantity_remaining * unit_cost), 2) into v_layers from public.stock_cost_layers;
  raise notice 'item layers total = %', v_layers;
end $$;

commit;

\echo '=== after: inventory accounts ==='
select l.account_code, round(sum(l.debit - l.credit), 4) as net
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code in ('1300','1310','1320','3200','3900','4900','5100') group by 1 order by 1;

\echo '=== GL inventory vs item layers ==='
select round(sum(case when account_code in ('1300','1310','1320') then debit - credit else 0 end), 2) as gl_inventory,
       (select round(sum(quantity_remaining * unit_cost), 2) from public.stock_cost_layers) as layers
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted';

\echo '=== balance sheet check (assets = liabilities + equity) ==='
with bal as (
  select coa.account_type, sum(l.debit - l.credit) as net
  from public.journal_lines l
  join public.journals j on j.id = l.journal_id and j.status = 'posted'
  join public.chart_of_accounts coa on coa.id = l.account_id
  group by 1)
select round(sum(case when account_type in ('asset','expense','cost_of_sales') then net else 0 end), 2) as debit_side,
       round(sum(case when account_type in ('liability','equity','revenue') then net else 0 end), 2) as credit_side,
       round(sum(case when account_type in ('asset','expense','cost_of_sales') then net else -net end), 2) as difference
from bal;

\echo '=== unbalanced journals ==='
select count(*) as unbalanced from (
  select j.id from public.journals j join public.journal_lines l on l.journal_id = j.id
  where j.status = 'posted' group by j.id having round(sum(l.debit),2) <> round(sum(l.credit),2)) x;
