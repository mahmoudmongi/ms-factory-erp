-- Test-only: align item quantities with the owner's Manager stock summary.
-- The imported file contains extra SALES-FG/SALES-PUR stock-count rows that are
-- not in the report. We keep the return rows and reclassify them as sales/purchase
-- returns, then post only the net correction needed for each item.
begin;

create temporary table _report_stock(sku text primary key, expected numeric not null) on commit drop;
insert into _report_stock(sku,expected) values
('MGR-0065',0),('MGR-0064',0),('MGR-0069',0),('MGR-0063',1),('MGR-0067',0),
('MGR-0047',0),('MGR-0072',0),('MGR-0071',0),('MGR-0043',497),('MGR-0049',159.5),
('MGR-0052',0),('MGR-0040',0),('MGR-0059',0),('MGR-0016',0),('MGR-0024',0),
('MGR-0007',0),('MGR-0004',1),('MGR-0019',0),('MGR-0013',0),('MGR-0031',0),
('MGR-0005',0),('MGR-0036',0),('MGR-0030',0),('MGR-0037',0),('MGR-0001',0),
('MGR-0017',0),('MGR-0034',0),('MGR-0002',85),('MGR-0023',0),('MGR-0051',473),
('MGR-0066',0),('MGR-0068',0),('MGR-0038',102.53),('MGR-0056',25.5),('MGR-0015',652),
('MGR-0060',0),('MGR-0044',0),('MGR-0070',0),('MGR-0046',0),('MGR-0054',0.5),
('MGR-0039',272),('MGR-0055',0),('MGR-0032',1200),('MGR-0009',0),('MGR-0008',0),
('MGR-0028',0),('MGR-0025',44),('MGR-0057',0),('MGR-0018',48),('MGR-0058',0),
('MGR-0006',0),('MGR-0048',112),('MGR-0029',72),('MGR-0026',280),('MGR-0021',0),
('MGR-0012',0),('MGR-0011',135),('MGR-0010',0),('MGR-0061',0),('MGR-0003',44),
('MGR-0033',98),('MGR-0073',12),('MGR-0041',0),('MGR-0062',108),('MGR-0022',0),
('MGR-0014',0),('MGR-0035',0),('MGR-0045',0),('MGR-0020',0),('MGR-0050',0),
('MGR-0027',0),('MGR-0042',0),('MGR-0053',0);

do $align$
declare
  v_org uuid;
  v_branch uuid;
  v_user uuid;
  r record;
  v_delta numeric;
  v_cost numeric;
  v_warehouse uuid;
  v_inventory uuid;
  v_adjust uuid;
  v_journal uuid;
  v_movement uuid;
  v_kind text;
  v_unit text;
begin
  select id into v_org from public.organizations order by created_at limit 1;
  select id into v_branch from public.branches where organization_id=v_org order by created_at limit 1;
  select id into v_user from public.profiles where username='mahmoud.mongy' and is_active limit 1;
  if v_org is null or v_branch is null or v_user is null then raise exception 'Missing Test organization, branch, or user'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',v_user,'role','authenticated')::text,true);

  -- Existing imported return rows are real inventory movements; name them as returns.
  update public.stock_movements sm
     set movement_type='sales_return'
   where sm.movement_type='stock_count_adjustment' and sm.quantity_in>0
     and sm.journal_id in (select id from public.journals where journal_number in ('JV-STOCK-SC-MGR-RET-FG','JV-STOCK-SC-MGR-RET-PUR'));
  update public.stock_movements sm
     set movement_type='purchase_return'
   where sm.movement_type='stock_count_adjustment' and sm.quantity_out>0
     and sm.journal_id in (select id from public.journals where journal_number in ('JV-STOCK-SC-MGR-RET-FG','JV-STOCK-SC-MGR-RET-RAW'));

  for r in
    select p.id,p.sku,p.name_ar,p.product_kind,p.base_unit,
           coalesce(sum(sm.quantity_in-sm.quantity_out),0) current_qty,
           rs.expected
      from public.products p
      join _report_stock rs on rs.sku=p.sku
      left join public.stock_movements sm on sm.product_id=p.id
     group by p.id,p.sku,p.name_ar,p.product_kind,p.base_unit,rs.expected
  loop
    v_delta:=round(r.expected-r.current_qty,4);
    if abs(v_delta)>0.0001 then
      select warehouse_id into v_warehouse from public.stock_movements where product_id=r.id order by movement_date desc limit 1;
      if v_warehouse is null then select id into v_warehouse from public.warehouses where branch_id=v_branch and is_active order by created_at limit 1; end if;
      select coalesce((select unit_cost from public.stock_movements where product_id=r.id and quantity_in>0 order by movement_date desc limit 1),0) into v_cost;
      if v_cost<=0 then v_cost:=1; end if;
      v_kind:=case when r.product_kind in ('raw_material','accessory') then '1300'
                   when r.product_kind='finished_good' then '1320' else '1330' end;
      select id into v_inventory from public.chart_of_accounts where organization_id=v_org and account_code=v_kind and is_active and allow_posting;
      select id into v_adjust from public.chart_of_accounts where organization_id=v_org and account_code='4900' and is_active and allow_posting;
      if v_inventory is null or v_adjust is null then raise exception 'Missing inventory/adjustment account for %',r.sku; end if;
      if not exists(select 1 from public.journals where branch_id=v_branch and journal_number='MGR-ADJ-STOCKFIX-'||r.sku) then
        if v_delta>0 then
          v_journal:=private.create_journal_draft_impl(v_org,v_branch,'MGR-ADJ-STOCKFIX-'||r.sku,'2026-12-23',
            'تسوية كمية مخزون '||r.sku||' لمطابقة تقرير Manager',
            jsonb_build_array(
              jsonb_build_object('account_id',v_inventory,'debit',round(abs(v_delta)*v_cost,2),'credit',0,'currency_code','EGP','exchange_rate',1,'description','تسوية مخزون '||r.sku),
              jsonb_build_object('account_id',v_adjust,'debit',0,'credit',round(abs(v_delta)*v_cost,2),'currency_code','EGP','exchange_rate',1,'description','تسوية مخزون '||r.sku)
            ));
        else
          v_journal:=private.create_journal_draft_impl(v_org,v_branch,'MGR-ADJ-STOCKFIX-'||r.sku,'2026-12-23',
            'تسوية كمية مخزون '||r.sku||' لمطابقة تقرير Manager',
            jsonb_build_array(
              jsonb_build_object('account_id',v_adjust,'debit',round(abs(v_delta)*v_cost,2),'credit',0,'currency_code','EGP','exchange_rate',1,'description','تسوية مخزون '||r.sku),
              jsonb_build_object('account_id',v_inventory,'debit',0,'credit',round(abs(v_delta)*v_cost,2),'currency_code','EGP','exchange_rate',1,'description','تسوية مخزون '||r.sku)
            ));
        end if;
        perform private.post_journal_impl(v_journal);
      else
        select id into v_journal from public.journals where branch_id=v_branch and journal_number='MGR-ADJ-STOCKFIX-'||r.sku;
      end if;
      insert into public.stock_movements(
        organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
        quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,journal_id
      ) values (
        v_org,v_branch,v_warehouse,r.id,now(),'stock_count_adjustment',
        greatest(v_delta,0),greatest(-v_delta,0),v_cost,v_user,abs(v_delta),r.base_unit,1,v_journal
      ) returning id into v_movement;
    end if;
  end loop;
end
$align$;

do $verify$
declare r record;
begin
  for r in
    select p.sku,rs.expected,coalesce(sum(sm.quantity_in-sm.quantity_out),0) actual
      from public.products p join _report_stock rs on rs.sku=p.sku
      left join public.stock_movements sm on sm.product_id=p.id
     group by p.sku,rs.expected
    having abs(rs.expected-coalesce(sum(sm.quantity_in-sm.quantity_out),0))>0.0001
  loop
    raise exception 'Stock mismatch %: expected %, actual %',r.sku,r.expected,r.actual;
  end loop;
  raise notice 'All 73 item balances match the Manager stock summary';
end
$verify$;

commit;
