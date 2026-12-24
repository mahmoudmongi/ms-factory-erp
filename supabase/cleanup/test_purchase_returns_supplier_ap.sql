-- The three remaining units were genuine supplier returns (Manager debit
-- notes), but their stock-count journals charged 6400 inventory losses and
-- never reduced the supplier balance. Reclassify the cost with one posted
-- journal: debit 2100 (per supplier) / credit 6400, 5,931.02 total.
-- Stock quantities, costs and layers are untouched.

\pset pager off

\echo '=== before: 2100 and 6400 journal balances ==='
select l.account_code, l.party_id, round(sum(l.debit - l.credit), 2) as balance
from public.journal_lines l join public.journals j on j.id = l.journal_id
where j.status = 'posted' and l.account_code = '2100' and l.party_id in
      ('c0b405d4-40e6-47ef-98e4-293a692a5fa9','61b4463e-52a0-42df-94af-3d1f8fa2e846','5d38bb75-36ef-483b-8797-7bcd44049268')
group by 1,2 order by 2;
select round(sum(debit - credit), 2) as balance_6400
from public.journal_lines l join public.journals j on j.id = l.journal_id
where l.account_code = '6400' and j.status = 'posted';

begin;

do $$
declare
  v_org uuid;
  v_branch uuid;
  v_branches int;
  v_periods int;
  v_currency char(3);
begin
  select count(distinct branch_id) into v_branches
  from public.stock_movements
  where id in ('b516b3e3-f026-495a-8e28-25524ed0e489','b7e2c849-b922-4cfb-b201-02294b4cf5ae','59f9c4ab-3531-4e71-80cd-58e778a36c63');
  select organization_id into v_org from public.stock_movements where id = 'b516b3e3-f026-495a-8e28-25524ed0e489';
  if v_branches <> 1 then
    raise exception 'The three movements span % branches', v_branches;
  end if;
  select branch_id into v_branch from public.stock_movements where id = 'b516b3e3-f026-495a-8e28-25524ed0e489';

  select count(*) into v_periods from public.financial_periods
  where organization_id = v_org and status = 'open'
    and start_date <= date '2026-12-23' and end_date >= date '2026-12-23';
  if v_periods <> 1 then
    raise exception 'Expected exactly one open period covering 2026-12-23, found %', v_periods;
  end if;

  if exists (select 1 from public.journals where branch_id = v_branch and journal_number = 'JV-PRET-MGR-20261224') then
    raise exception 'Journal JV-PRET-MGR-20261224 already exists';
  end if;

  select l.currency_code into v_currency
  from public.stock_movements m
  join public.journal_lines l on l.journal_id = m.journal_id and l.account_code = '6400'
  where m.id = 'b516b3e3-f026-495a-8e28-25524ed0e489'
  limit 1;
end $$;

create temp table pret_lines on commit drop as
select m.id as movement_id,
       m.organization_id,
       m.branch_id,
       p.name_ar as product,
       case m.product_id
         when (select id from public.products where trim(name_ar) = 'اكسفورد مصري' limit 1)
           then 'c0b405d4-40e6-47ef-98e4-293a692a5fa9'::uuid
         when (select id from public.products where trim(name_ar) = 'بنجالين مضلغ' limit 1)
           then '61b4463e-52a0-42df-94af-3d1f8fa2e846'::uuid
         else '5d38bb75-36ef-483b-8797-7bcd44049268'::uuid
       end as party_id,
       round(m.quantity_out * m.unit_cost, 2) as amount
from public.stock_movements m
join public.products p on p.id = m.product_id
where m.id in ('b516b3e3-f026-495a-8e28-25524ed0e489','b7e2c849-b922-4cfb-b201-02294b4cf5ae','59f9c4ab-3531-4e71-80cd-58e778a36c63')
  and m.movement_type = 'purchase_return'
  and m.purchase_return_id is null;

insert into public.journals(id, organization_id, branch_id, journal_number, journal_date, description, status)
select gen_random_uuid(), t.organization_id, t.branch_id, 'JV-PRET-MGR-20261224', date '2026-12-23',
       'مرتجع مشتريات مستورد من Manager — تحويل التكلفة من خسائر الجرد إلى ذمم الموردين',
       'draft'
from (select distinct organization_id, branch_id from pret_lines) t;

insert into public.journal_lines(journal_id, account_code, account_id, party_id, description, debit, credit, currency_code, exchange_rate)
select j.id, '2100', coa.id, t.party_id, 'مرتجع مشتريات · ' || t.product, t.amount, 0, 'EGP', 1
from pret_lines t
join public.journals j on j.branch_id = t.branch_id and j.journal_number = 'JV-PRET-MGR-20261224'
join public.chart_of_accounts coa on coa.organization_id = t.organization_id and coa.account_code = '2100';

insert into public.journal_lines(journal_id, account_code, account_id, description, debit, credit, currency_code, exchange_rate)
select j.id, '6400', coa.id, 'مرتجع مشتريات · ' || t.product, 0, t.amount, 'EGP', 1
from pret_lines t
join public.journals j on j.branch_id = t.branch_id and j.journal_number = 'JV-PRET-MGR-20261224'
join public.chart_of_accounts coa on coa.organization_id = t.organization_id and coa.account_code = '6400';

update public.journals set status = 'posted', posted_at = now()
where journal_number = 'JV-PRET-MGR-20261224' and status = 'draft';

update public.stock_movements m
set journal_id = j.id
from pret_lines t
join public.journals j on j.branch_id = t.branch_id and j.journal_number = 'JV-PRET-MGR-20261224'
where m.id = t.movement_id;

insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
select t.organization_id, t.branch_id, null, 'inventory.purchase_return.cost_reclassified', 'stock_movements', t.movement_id,
       jsonb_build_object('account', '6400', 'treatment', 'inventory loss'),
       jsonb_build_object('account', '2100', 'party_id', t.party_id, 'treatment', 'supplier return', 'amount', t.amount,
                          'journal', 'JV-PRET-MGR-20261224')
from pret_lines t;

commit;

\echo '=== journal lines ==='
select l.account_code, l.party_id, l.description, l.debit, l.credit
from public.journal_lines l join public.journals j on j.id = l.journal_id
where j.journal_number = 'JV-PRET-MGR-20261224'
order by l.account_code desc, l.debit desc;

\echo '=== after: 2100 and 6400 journal balances ==='
select l.account_code, l.party_id, round(sum(l.debit - l.credit), 2) as balance
from public.journal_lines l join public.journals j on j.id = l.journal_id
where j.status = 'posted' and l.account_code = '2100' and l.party_id in
      ('c0b405d4-40e6-47ef-98e4-293a692a5fa9','61b4463e-52a0-42df-94af-3d1f8fa2e846','5d38bb75-36ef-483b-8797-7bcd44049268')
group by 1,2 order by 2;
select round(sum(debit - credit), 2) as balance_6400
from public.journal_lines l join public.journals j on j.id = l.journal_id
where l.account_code = '6400' and j.status = 'posted';

\echo '=== controls ==='
select count(*) as unbalanced_journals from (
  select j.id from public.journals j join public.journal_lines l on l.journal_id = j.id
  where j.status = 'posted' group by j.id having round(sum(l.debit), 2) <> round(sum(l.credit), 2)
) x;
select round(sum(quantity_in - quantity_out), 4) as total_stock_qty from public.stock_movements;
