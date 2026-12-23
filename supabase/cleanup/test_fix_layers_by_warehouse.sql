-- Test-only: distribute each item's Manager valuation across the warehouses
-- where its stock actually sits, so inventory_valuation totals reconcile.
begin;

create temporary table _manager_inv(sku text primary key, value numeric not null) on commit drop;
insert into _manager_inv(sku,value) values
('MGR-0051',102709.47),('MGR-0026',62148.83),('MGR-0039',40800.00),('MGR-0033',36652.00),
('MGR-0032',35212.55),('MGR-0011',33573.15),('MGR-0002',30851.33),('MGR-0048',24604.80),
('MGR-0038',20939.75),('MGR-0023',17606.28),('MGR-0062',17437.32),('MGR-0056',17332.92),
('MGR-0003',16720.00),('MGR-0043',13676.84),('MGR-0029',12287.28),('MGR-0018',11166.46),
('MGR-0025',8777.29),('MGR-0015',8607.91),('MGR-0049',7439.03),('MGR-0073',3780.00),
('MGR-0004',180.00),('MGR-0063',165.00),('MGR-0054',50.00),
('MGR-0016',0),('MGR-0008',0),('MGR-0013',0),('MGR-0009',0),('MGR-0022',0),
('MGR-0021',0),('MGR-0014',0),('MGR-0035',0),('MGR-0020',0),('MGR-0027',0),
('MGR-0045',0),('MGR-0017',0),('MGR-0001',0),('MGR-0044',0),('MGR-0005',0),
('MGR-0030',0),('MGR-0010',0),('MGR-0057',0),('MGR-0012',0),('MGR-0058',0),
('MGR-0059',0),('MGR-0031',0),('MGR-0034',0),('MGR-0036',0),('MGR-0037',0),
('MGR-0060',0),('MGR-0041',0),('MGR-0061',0),('MGR-0019',0),('MGR-0007',0),
('MGR-0024',0),('MGR-0028',0),('MGR-0006',0);

do $fix$
declare
  v_org uuid; v_branch uuid; r record; w record; v_total numeric; v_cost numeric;
begin
  select b.organization_id,b.id into v_org,v_branch from public.branches b order by b.created_at limit 1;
  delete from public.stock_cost_layers where branch_id=v_branch;
  for r in
    select p.id,p.sku,mi.value,
      coalesce((select sum(greatest(q.qty,0)) from (
        select sum(sm.quantity_in-sm.quantity_out) qty
        from public.stock_movements sm where sm.product_id=p.id group by sm.warehouse_id
      ) q),0) total_qty
    from public.products p join _manager_inv mi on mi.sku=p.sku
  loop
    if r.sku='MGR-0023' or r.total_qty<=0 or r.value<=0 then continue; end if;
    v_cost:=r.value/r.total_qty;
    for w in
      select sm.warehouse_id,sum(sm.quantity_in-sm.quantity_out) qty
      from public.stock_movements sm where sm.product_id=r.id
      group by sm.warehouse_id having sum(sm.quantity_in-sm.quantity_out)>0
    loop
      insert into public.stock_cost_layers(
        organization_id,branch_id,warehouse_id,product_id,quantity_remaining,unit_cost,layer_date
      ) values (v_org,v_branch,w.warehouse_id,r.id,w.qty,v_cost,now());
    end loop;
  end loop;
  select round(sum(quantity_remaining*unit_cost),2),round(sum(quantity_remaining),2) into v_total,v_cost from public.stock_cost_layers;
  if v_total<>505111.93 then raise exception 'Layer value % <> 505,111.93',v_total; end if;
  raise notice 'Layers rebuilt by warehouse: value %, qty %',v_total,v_cost;
end
$fix$;
commit;
