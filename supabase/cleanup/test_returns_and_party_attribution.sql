-- 1) Owner decision: the three stock exits are supplier returns (Manager debit
--    notes MGR-PR-1/2/3), not scrap. Restore the document links; the ledger is
--    already correct through MGR-MJ-DN2-* so nothing is posted here.
-- 2) Attribute the 1200/2100 lines of the imported invoice journals to their
--    document party so per-party GL tracking matches the statements.

\pset pager off

\echo '=== before ==='
select movement_type, count(*) from public.stock_movements
where id in ('b516b3e3-f026-495a-8e28-25524ed0e489','b7e2c849-b922-4cfb-b201-02294b4cf5ae','59f9c4ab-3531-4e71-80cd-58e778a36c63')
group by 1;
select l.account_code, count(*) as unattributed_lines
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code in ('1200','2100') and l.party_id is null
  and (exists (select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
    or exists (select 1 from public.sales_invoices si where si.journal_id = j.id))
group by 1 order by 1;

begin;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.stock_movements
  where id in ('b516b3e3-f026-495a-8e28-25524ed0e489','b7e2c849-b922-4cfb-b201-02294b4cf5ae','59f9c4ab-3531-4e71-80cd-58e778a36c63')
    and movement_type = 'stock_write_off';
  if v_n <> 3 then raise exception 'Expected the 3 movements to be stock_write_off, found %', v_n; end if;

  select count(*) into v_n from public.purchase_return_lines l
  join public.purchase_returns r on r.id = l.purchase_return_id
  where r.return_number in ('MGR-PR-1','MGR-PR-2','MGR-PR-3') and l.stock_movement_id is null;
  if v_n <> 3 then raise exception 'Expected 3 free return lines, found %', v_n; end if;
end $$;

create temp table restore on commit drop as
select m.id as movement_id, r.id as return_id, l.id as return_line_id, r.return_number
from (values
  ('b516b3e3-f026-495a-8e28-25524ed0e489'::uuid, 'MGR-PR-2'),
  ('b7e2c849-b922-4cfb-b201-02294b4cf5ae'::uuid, 'MGR-PR-1'),
  ('59f9c4ab-3531-4e71-80cd-58e778a36c63'::uuid, 'MGR-PR-3')
) v(movement_id, return_number)
join public.stock_movements m on m.id = v.movement_id
join public.purchase_returns r on r.return_number = v.return_number
join public.purchase_return_lines l on l.purchase_return_id = r.id;

update public.stock_movements m
set movement_type = 'purchase_return', purchase_return_id = t.return_id, purchase_return_line_id = t.return_line_id
from restore t where m.id = t.movement_id;

update public.purchase_return_lines l
set stock_movement_id = t.movement_id
from restore t where l.id = t.return_line_id;

insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
select m.organization_id, m.branch_id, null, 'inventory.movement.reclassified', 'stock_movements', m.id,
       jsonb_build_object('movement_type', 'stock_write_off'),
       jsonb_build_object('movement_type', 'purchase_return', 'return_number', t.return_number,
                          'reason', 'matches Manager debit notes MGR-PR-1/2/3')
from restore t join public.stock_movements m on m.id = t.movement_id;

-- party attribution for the invoice journals
update public.journal_lines l
set party_id = d.party_id
from public.journals j
join public.purchase_invoices pi on pi.journal_id = j.id
join public.documents d on d.id = pi.document_id
where l.journal_id = j.id and l.account_code = '2100' and l.party_id is null and d.party_id is not null;

update public.journal_lines l
set party_id = d.party_id
from public.journals j
join public.sales_invoices si on si.journal_id = j.id
join public.documents d on d.id = si.document_id
where l.journal_id = j.id and l.account_code = '1200' and l.party_id is null and d.party_id is not null;

commit;

\echo '=== after: movements ==='
select m.movement_type, p.name_ar, m.quantity_out, r.return_number
from public.stock_movements m
join public.products p on p.id = m.product_id
left join public.purchase_returns r on r.id = m.purchase_return_id
where m.id in ('b516b3e3-f026-495a-8e28-25524ed0e489','b7e2c849-b922-4cfb-b201-02294b4cf5ae','59f9c4ab-3531-4e71-80cd-58e778a36c63')
order by p.name_ar;

\echo '=== after: attribution left ==='
select l.account_code, count(*) as still_unattributed
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code in ('1200','2100') and l.party_id is null
  and (exists (select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
    or exists (select 1 from public.sales_invoices si where si.journal_id = j.id))
group by 1 order by 1;

\echo '=== controls ==='
select l.account_code, round(sum(l.debit - l.credit), 2) as net
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code in ('1200','2100','6400') group by 1 order by 1;
select count(*) as unbalanced from (
  select j.id from public.journals j join public.journal_lines l on l.journal_id = j.id
  where j.status = 'posted' group by j.id having round(sum(l.debit),2) <> round(sum(l.credit),2)) x;
select round(sum(quantity_in - quantity_out), 4) as total_stock_qty from public.stock_movements;
