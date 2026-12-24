-- Owner decision 2026-12-24: the three stock exits are scrap/write-off, not
-- supplier returns. Unlink them from MGR-PR-1/2/3 and classify them
-- stock_write_off. Quantity, cost, valuation and the ledger are untouched.

\pset pager off

\echo '=== before ==='
select m.id, m.movement_type, p.name_ar, m.quantity_out, m.purchase_return_id, m.purchase_return_line_id
from public.stock_movements m join public.products p on p.id = m.product_id
where m.id in ('b516b3e3-f026-495a-8e28-25524ed0e489','b7e2c849-b922-4cfb-b201-02294b4cf5ae','59f9c4ab-3531-4e71-80cd-58e778a36c63')
order by p.name_ar;

begin;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.stock_movements
  where id in ('b516b3e3-f026-495a-8e28-25524ed0e489','b7e2c849-b922-4cfb-b201-02294b4cf5ae','59f9c4ab-3531-4e71-80cd-58e778a36c63')
    and movement_type = 'purchase_return'
    and purchase_return_id is not null;
  if v_n <> 3 then
    raise exception 'Expected 3 purchase_return movements linked to documents, found %', v_n;
  end if;
end $$;

update public.purchase_return_lines l
set stock_movement_id = null
where l.stock_movement_id in ('b516b3e3-f026-495a-8e28-25524ed0e489','b7e2c849-b922-4cfb-b201-02294b4cf5ae','59f9c4ab-3531-4e71-80cd-58e778a36c63');

update public.stock_movements m
set movement_type = 'stock_write_off',
    purchase_return_id = null,
    purchase_return_line_id = null
where m.id in ('b516b3e3-f026-495a-8e28-25524ed0e489','b7e2c849-b922-4cfb-b201-02294b4cf5ae','59f9c4ab-3531-4e71-80cd-58e778a36c63');

insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
select m.organization_id, m.branch_id, null, 'inventory.movement.reclassified', 'stock_movements', m.id,
       jsonb_build_object('movement_type', 'purchase_return', 'purchase_return_id', 'MGR-PR-1/2/3'),
       jsonb_build_object('movement_type', 'stock_write_off', 'reason', 'owner decision: scrap, not supplier return',
                          'ledger', 'unchanged, loss already in 6400 via stock count journal')
from public.stock_movements m
where m.id in ('b516b3e3-f026-495a-8e28-25524ed0e489','b7e2c849-b922-4cfb-b201-02294b4cf5ae','59f9c4ab-3531-4e71-80cd-58e778a36c63');

commit;

\echo '=== after ==='
select m.id, m.movement_type, p.name_ar, m.quantity_out, m.unit_cost, m.purchase_return_id
from public.stock_movements m join public.products p on p.id = m.product_id
where m.id in ('b516b3e3-f026-495a-8e28-25524ed0e489','b7e2c849-b922-4cfb-b201-02294b4cf5ae','59f9c4ab-3531-4e71-80cd-58e778a36c63')
order by p.name_ar;

\echo '=== all write-off movements ==='
select p.name_ar, count(*) as moves, round(sum(m.quantity_out), 2) as qty,
       round(sum(m.quantity_out * m.unit_cost), 2) as cost
from public.stock_movements m join public.products p on p.id = m.product_id
where m.movement_type = 'stock_write_off'
group by 1 order by 1;

\echo '=== controls ==='
select round(sum(quantity_in - quantity_out), 4) as total_stock_qty from public.stock_movements;
select l.account_code, round(sum(l.debit - l.credit), 2) as net
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code in ('2100','3900','4900','6400')
group by 1 order by 1;
select count(*) as returns_without_movements from public.purchase_return_lines where stock_movement_id is null;
