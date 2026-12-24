-- Manager's debit notes MGR-PR-1/2/3 already carry these three returns and
-- already reduced the suppliers (their journals MGR-MJ-DN2-* debit 2100), so
-- JV-PRET-MGR-20261224 and its FIX journal double-booked the supplier side.
-- Reverse both and attach the existing stock-count movements to the real
-- return documents; no new journal, no stock change.

\pset pager off

\echo '=== before ==='
select l.account_code, round(sum(l.debit - l.credit), 2) as net
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code in ('2100','3900','6400')
group by 1 order by 1;

begin;

do $$
declare
  v_src uuid;
  v_n int;
begin
  select id into v_src from public.journals where journal_number = 'JV-PRET-MGR-20261224';
  select id into v_src from public.journals where journal_number = 'JV-PRET-MGR-20261224-FIX';
  if v_src is null then raise exception 'JV-PRET-MGR-20261224-FIX not found'; end if;
  if exists (select 1 from public.journals where journal_number in
             ('REV-JV-PRET-MGR-20261224','REV-JV-PRET-MGR-20261224-FIX')) then
    raise exception 'Reversal journals already exist';
  end if;
  select count(*) into v_n from public.purchase_returns
  where return_number in ('MGR-PR-1','MGR-PR-2','MGR-PR-3') and status = 'posted';
  if v_n <> 3 then raise exception 'Expected MGR-PR-1..3 posted, found %', v_n; end if;
  select count(*) into v_n from public.purchase_return_lines l
  join public.purchase_returns r on r.id = l.purchase_return_id
  where r.return_number in ('MGR-PR-1','MGR-PR-2','MGR-PR-3') and l.stock_movement_id is not null;
  if v_n <> 0 then raise exception 'Return lines already carry stock movements (%)', v_n; end if;
end $$;

-- reversal of both journals, line by line
insert into public.journals(id, organization_id, branch_id, journal_number, journal_date, description, status)
select gen_random_uuid(), j.organization_id, j.branch_id,
       'REV-' || j.journal_number, j.journal_date,
       'عكس القيد ' || j.journal_number || ' — المرتجع مسجل في مستندات Manager',
       'draft'
from public.journals j
where j.journal_number in ('JV-PRET-MGR-20261224','JV-PRET-MGR-20261224-FIX');

insert into public.journal_lines(journal_id, account_code, account_id, party_id, description, debit, credit, currency_code, exchange_rate)
select rev.id, l.account_code, l.account_id, l.party_id, 'عكس: ' || coalesce(l.description,''),
       l.credit, l.debit, l.currency_code, l.exchange_rate
from public.journals orig
join public.journal_lines l on l.journal_id = orig.id
join public.journals rev on rev.journal_number = 'REV-' || orig.journal_number
where orig.journal_number in ('JV-PRET-MGR-20261224','JV-PRET-MGR-20261224-FIX');

update public.journals set status = 'posted', posted_at = now()
where journal_number like 'REV-JV-PRET-MGR-20261224%' and status = 'draft';

-- attach the three stock-count movements to the Manager return documents
create temp table pret_links on commit drop as
select m.id as movement_id, r.id as return_id, l.id as return_line_id, r.return_number, p.name_ar
from (values
  ('b516b3e3-f026-495a-8e28-25524ed0e489'::uuid, 'MGR-PR-2'),
  ('b7e2c849-b922-4cfb-b201-02294b4cf5ae'::uuid, 'MGR-PR-1'),
  ('59f9c4ab-3531-4e71-80cd-58e778a36c63'::uuid, 'MGR-PR-3')
) v(movement_id, return_number)
join public.stock_movements m on m.id = v.movement_id
join public.purchase_returns r on r.return_number = v.return_number
join public.purchase_return_lines l on l.purchase_return_id = r.id
join public.products p on p.id = m.product_id
where m.movement_type = 'purchase_return';

do $$
declare v_n int;
begin
  select count(*) into v_n from pret_links;
  if v_n <> 3 then raise exception 'Expected 3 movement links, got %', v_n; end if;
end $$;

update public.stock_movements m
set purchase_return_id = t.return_id,
    purchase_return_line_id = t.return_line_id,
    journal_id = null
from pret_links t
where m.id = t.movement_id;

update public.purchase_return_lines l
set stock_movement_id = t.movement_id
from pret_links t
where l.id = t.return_line_id;

insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
select m.organization_id, m.branch_id, null, 'inventory.purchase_return.linked_to_document', 'stock_movements', m.id,
       jsonb_build_object('purchase_return_id', null, 'journal', 'JV-PRET-MGR-20261224'),
       jsonb_build_object('purchase_return_id', t.return_id, 'return_number', t.return_number,
                          'return_line_id', t.return_line_id,
                          'reason', 'Manager debit note already booked the supplier side')
from pret_links t join public.stock_movements m on m.id = t.movement_id;

commit;

\echo '=== after: account balances ==='
select l.account_code, round(sum(l.debit - l.credit), 2) as net
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code in ('2100','3900','6400')
group by 1 order by 1;

\echo '=== linked movements ==='
select r.return_number, p.name_ar, m.quantity_out, m.unit_cost, m.purchase_return_id is not null as linked,
       l.stock_movement_id is not null as line_linked
from public.purchase_return_lines l
join public.purchase_returns r on r.id = l.purchase_return_id
join public.products p on p.id = l.product_id
left join public.stock_movements m on m.id = l.stock_movement_id
where r.return_number in ('MGR-PR-1','MGR-PR-2','MGR-PR-3');

\echo '=== controls ==='
select count(*) as unbalanced_journals from (
  select j.id from public.journals j join public.journal_lines l on l.journal_id = j.id
  where j.status = 'posted' group by j.id having round(sum(l.debit), 2) <> round(sum(l.credit), 2)
) x;
select round(sum(quantity_in - quantity_out), 4) as total_stock_qty from public.stock_movements;
