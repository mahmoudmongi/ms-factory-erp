-- JV-PRET-MGR-20261224 moved 5,931.02 from 6400 to 2100 (correct for the
-- supplier balance) but 6400 had already been forced to Manager's 1,029.04 by
-- MGR-ADJ-MANAGER-FINAL, so the expense side must come back and the matching
-- difference leave the 3900 suspense account instead.
-- Result: 6400 = 1,029.04 (Manager), 2100 lower by 5,931.02, 3900 lower by
-- 5,931.02, net profit unchanged.

\pset pager off

\echo '=== before ==='
select l.account_code, round(sum(l.debit - l.credit), 2) as net
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code in ('3900','6400')
group by 1 order by 1;

begin;

do $$
declare
  v_branch uuid;
  v_org uuid;
  v_net_6400 numeric;
  v_periods int;
begin
  select branch_id, organization_id into v_branch, v_org
  from public.journals where journal_number = 'JV-PRET-MGR-20261224';
  if v_branch is null then
    raise exception 'JV-PRET-MGR-20261224 not found';
  end if;
  if exists (select 1 from public.journals where branch_id = v_branch and journal_number = 'JV-PRET-MGR-20261224-FIX') then
    raise exception 'JV-PRET-MGR-20261224-FIX already exists';
  end if;
  select round(sum(l.debit - l.credit), 2) into v_net_6400
  from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
  where l.account_code = '6400';
  if v_net_6400 <> -4901.98 then
    raise exception 'Expected 6400 net -4901.98 before the fix, found %', v_net_6400;
  end if;
  select count(*) into v_periods from public.financial_periods
  where organization_id = v_org and status = 'open'
    and start_date <= date '2026-12-23' and end_date >= date '2026-12-23';
  if v_periods <> 1 then
    raise exception 'Expected exactly one open period covering 2026-12-23, found %', v_periods;
  end if;
end $$;

insert into public.journals(id, organization_id, branch_id, journal_number, journal_date, description, status)
select gen_random_uuid(), organization_id, branch_id, 'JV-PRET-MGR-20261224-FIX', date '2026-12-23',
       'تصحيح مقابل مرتجع المشتريات المستورد: إعادة 6400 إلى رقم Manager وتحميل الفرق على حساب معلق',
       'draft'
from public.journals where journal_number = 'JV-PRET-MGR-20261224';

insert into public.journal_lines(journal_id, account_code, account_id, description, debit, credit, currency_code, exchange_rate)
select j.id, v.code, coa.id, v.description, v.debit, v.credit, 'EGP', 1
from public.journals j
cross join (values
  ('6400', 'إعادة خسائر فروق الجرد إلى 1,029.04 بعد تصنيف المرتجع كذمم موردين', 5931.02::numeric, 0::numeric),
  ('3900', 'مقابل تصحيح مرتجع مشتريات مستورد من Manager', 0::numeric, 5931.02::numeric)
) as v(code, description, debit, credit)
join public.chart_of_accounts coa on coa.organization_id = j.organization_id and coa.account_code = v.code
where j.journal_number = 'JV-PRET-MGR-20261224-FIX';

update public.journals set status = 'posted', posted_at = now()
where journal_number = 'JV-PRET-MGR-20261224-FIX' and status = 'draft';

insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
select j.organization_id, j.branch_id, null, 'accounting.journal.posted', 'journals', j.id,
       jsonb_build_object('balance_6400', -4901.98),
       jsonb_build_object('balance_6400', 1029.04, 'suspense_3900_credit', 5931.02,
                          'reason', 'purchase returns belong in AP, not in the forced 6400 figure')
from public.journals j where j.journal_number = 'JV-PRET-MGR-20261224-FIX';

commit;

\echo '=== after ==='
select l.account_code, round(sum(l.debit - l.credit), 2) as net
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code in ('3900','6400')
group by 1 order by 1;

select l.account_code, l.party_id, round(sum(l.debit - l.credit), 2) as net
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code = '2100'
  and l.party_id in ('c0b405d4-40e6-47ef-98e4-293a692a5fa9','61b4463e-52a0-42df-94af-3d1f8fa2e846','5d38bb75-36ef-483b-8797-7bcd44049268')
group by 1,2 order by 2;

\echo '=== controls ==='
select count(*) as unbalanced_journals from (
  select j.id from public.journals j join public.journal_lines l on l.journal_id = j.id
  where j.status = 'posted' group by j.id having round(sum(l.debit), 2) <> round(sum(l.credit), 2)
) x;
select round(sum(quantity_in - quantity_out), 4) as total_stock_qty from public.stock_movements;
