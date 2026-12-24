-- 1310 (mخزون تحت التشغيل) reads 17,606.28 against Manager's 17,606.27.
-- Post a 0.01 rounding entry against the suspense account 3900 so 1310 matches
-- Manager without touching any P&L figure.

\pset pager off

\echo '=== before ==='
select l.account_code, round(sum(l.debit - l.credit), 4) as net
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code in ('1310','3900') group by 1 order by 1;

begin;

do $$
declare
  v_curr numeric;
  v_target constant numeric := 17606.27;
  v_diff numeric;
  v_amount numeric;
  v_date date := coalesce((select max(journal_date) from public.journals where journal_number like 'MGR-ADJ%'), current_date);
  v_org uuid;
  v_branch uuid;
  v_journal uuid;
begin
  select round(sum(l.debit - l.credit), 4) into v_curr
  from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
  where l.account_code = '1310';

  v_diff := round(v_target - v_curr, 4);
  if abs(v_diff) < 0.00005 then
    raise notice 'nothing to adjust';
    return;
  end if;
  if abs(v_diff) > 0.01 then
    raise exception 'Refusing: 1310 differs from Manager by % (expected a rounding cent)', v_diff;
  end if;
  if exists (select 1 from public.journals where journal_number = 'MGR-ADJ-ROUNDING-1310') then
    raise exception 'Rounding journal already exists';
  end if;

  v_amount := abs(v_diff);
  select organization_id, branch_id into v_org, v_branch
  from public.journals where journal_number = 'MGR-ADJ-MANAGER-FINAL';

  insert into public.journals(organization_id, branch_id, journal_number, journal_date, description, status)
  values (v_org, v_branch, 'MGR-ADJ-ROUNDING-1310', v_date,
          'تقريب: تسوية فرق 0.0061 في حساب 1310 (مخزون تحت التشغيل) مع Manager', 'draft')
  returning id into v_journal;

  insert into public.journal_lines(journal_id, account_code, account_id, description, debit, credit, currency_code, exchange_rate)
  select v_journal, '1310', (select id from public.chart_of_accounts where organization_id = v_org and account_code = '1310'), 'تقريب 0.01',
         case when v_diff < 0 then 0 else v_amount end, case when v_diff < 0 then v_amount else 0 end, 'EGP', 1
  union all
  select v_journal, '3900', (select id from public.chart_of_accounts where organization_id = v_org and account_code = '3900'), 'تقريب 0.01',
         case when v_diff < 0 then v_amount else 0 end, case when v_diff < 0 then 0 else v_amount end, 'EGP', 1;

  update public.journals set status = 'posted', posted_at = now() where id = v_journal;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_org, v_branch, null, 'accounting.rounding_adjustment', 'journals', v_journal,
          jsonb_build_object('1310', v_curr), jsonb_build_object('1310', v_target, 'delta', v_diff));
end $$;

commit;

\echo '=== after ==='
select l.account_code, round(sum(l.debit - l.credit), 4) as net
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code in ('1310','3900','6400') group by 1 order by 1;

\echo '=== controls ==='
select count(*) as unbalanced from (
  select j.id from public.journals j join public.journal_lines l on l.journal_id = j.id
  where j.status = 'posted' group by j.id having round(sum(l.debit),2) <> round(sum(l.credit),2)) x;
