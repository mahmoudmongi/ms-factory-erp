-- Test-only: rebuild FIFO cost layers from the real movement history so layer
-- dates (and therefore FIFO aging) follow the acquisition date instead of the
-- day the layers were created. Quantities are consumed FIFO per product; the
-- unit cost stays the Manager valuation per item so the layer total does not
-- move. Run after test_restore_notes_and_stock_warehouse.sql.
begin;

create temporary table _manager_item_value(sku text primary key, value numeric not null) on commit drop;
insert into _manager_item_value(sku,value) values
  ('MGR-0051',102709.47),
  ('MGR-0026',62148.83),
  ('MGR-0039',40800.00),
  ('MGR-0033',36652.00),
  ('MGR-0032',35212.55),
  ('MGR-0011',33573.15),
  ('MGR-0002',30851.33),
  ('MGR-0048',24604.80),
  ('MGR-0038',20939.75),
  ('MGR-0023',17606.28),
  ('MGR-0062',17437.32),
  ('MGR-0056',17332.92),
  ('MGR-0003',16720.00),
  ('MGR-0043',13676.84),
  ('MGR-0029',12287.28),
  ('MGR-0018',11166.46),
  ('MGR-0025',8777.29),
  ('MGR-0015',8607.91),
  ('MGR-0049',7439.03),
  ('MGR-0073',3780.00),
  ('MGR-0004',180.00),
  ('MGR-0063',165.00),
  ('MGR-0054',50.00),
  ('MGR-0016',0),
  ('MGR-0008',0),
  ('MGR-0013',0),
  ('MGR-0009',0),
  ('MGR-0022',0),
  ('MGR-0021',0),
  ('MGR-0014',0),
  ('MGR-0035',0),
  ('MGR-0020',0),
  ('MGR-0027',0),
  ('MGR-0045',0),
  ('MGR-0017',0),
  ('MGR-0001',0),
  ('MGR-0044',0),
  ('MGR-0005',0),
  ('MGR-0030',0),
  ('MGR-0010',0),
  ('MGR-0057',0),
  ('MGR-0012',0),
  ('MGR-0058',0),
  ('MGR-0059',0),
  ('MGR-0031',0),
  ('MGR-0034',0),
  ('MGR-0036',0),
  ('MGR-0037',0),
  ('MGR-0060',0),
  ('MGR-0041',0),
  ('MGR-0061',0),
  ('MGR-0019',0),
  ('MGR-0007',0),
  ('MGR-0024',0),
  ('MGR-0028',0),
  ('MGR-0006',0);

do $fix$
declare
  v_org uuid;
  v_branch uuid;
  p record;
  mv record;
  v_qty numeric;
  v_avg numeric;
  i int;
  take numeric;
  left_out numeric;
  lot_date timestamptz[] := '{}';
  lot_wh uuid[] := '{}';
  lot_qty numeric[] := '{}';
  v_deficit numeric;
begin
  select b.organization_id, b.id into v_org, v_branch
  from public.branches b order by b.created_at limit 1;

  for p in
    select pr.id, pr.sku, mi.value
    from public.products pr
    join _manager_item_value mi on mi.sku = pr.sku
    order by pr.sku
  loop
    select coalesce(sum(sm.quantity_in - sm.quantity_out), 0) into v_qty
    from public.stock_movements sm where sm.product_id = p.id;

    delete from public.stock_cost_layers where product_id = p.id;

    if v_qty <= 0 or p.value <= 0 then
      continue;
    end if;

    v_avg := p.value / v_qty;
    lot_date := '{}';
    lot_wh := '{}';
    lot_qty := '{}';
    v_deficit := 0;

    for mv in
      select sm.movement_date, sm.warehouse_id, sm.quantity_in, sm.quantity_out
      from public.stock_movements sm
      where sm.product_id = p.id
      order by sm.movement_date, sm.created_at, sm.id
    loop
      if mv.quantity_in > 0 then
        -- An earlier issue that ran ahead of any receipt is carried as a
        -- deficit, so the next receipt only contributes what is left.
        take := mv.quantity_in - v_deficit;
        if take < 0 then
          v_deficit := -take;
          take := 0;
        else
          v_deficit := 0;
        end if;
        if take > 0 then
          lot_date := lot_date || mv.movement_date;
          lot_wh := lot_wh || mv.warehouse_id;
          lot_qty := lot_qty || take;
        end if;
      end if;
      if mv.quantity_out > 0 then
        left_out := mv.quantity_out;
        i := 1;
        while left_out > 0 and i <= coalesce(array_length(lot_qty, 1), 0) loop
          take := least(left_out, lot_qty[i]);
          lot_qty[i] := lot_qty[i] - take;
          left_out := left_out - take;
          i := i + 1;
        end loop;
        if left_out > 0 then
          v_deficit := v_deficit + left_out;
        end if;
      end if;
    end loop;

    for i in 1 .. coalesce(array_length(lot_qty, 1), 0) loop
      if lot_qty[i] > 0 then
        insert into public.stock_cost_layers(
          organization_id, branch_id, warehouse_id, product_id,
          quantity_remaining, unit_cost, layer_date)
        values (v_org, v_branch, lot_wh[i], p.id, lot_qty[i], v_avg, lot_date[i]);
      end if;
    end loop;
  end loop;
end
$fix$;

\echo '=== products whose layer quantity differs from the movement balance ==='
select p.sku, p.name_ar,
       round(mv.qty, 4) as movement_qty,
       round(coalesce(l.qty, 0), 4) as layer_qty
from (select product_id, sum(quantity_in - quantity_out) as qty
      from public.stock_movements group by product_id) mv
join public.products p on p.id = mv.product_id
left join (select product_id, sum(quantity_remaining) as qty
           from public.stock_cost_layers group by product_id) l on l.product_id = mv.product_id
where abs(mv.qty - coalesce(l.qty, 0)) > 0.0001
order by p.sku;

\echo '=== layer totals ==='
select round(sum(quantity_remaining), 4) as layer_qty,
       round(sum(quantity_remaining * unit_cost), 2) as layer_value,
       count(*) as layers,
       min(layer_date)::date as oldest_layer,
       max(layer_date)::date as newest_layer
from public.stock_cost_layers;

\echo '=== layers still dated today ==='
select count(*) as layers_dated_today
from public.stock_cost_layers
where layer_date >= date_trunc('day', now());

commit;
