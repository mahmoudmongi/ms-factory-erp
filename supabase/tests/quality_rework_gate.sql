-- QA-only regression: quality -> rework -> reinspection -> inventory receipt.
-- Run against the QA database SQL editor only. The entire scenario is rolled back.
begin;

do $$
declare
  v_user uuid;
  v_order uuid;
  v_qty numeric;
  v_no text;
  v_inspection uuid;
  v_rework uuid;
  v_reinspection uuid;
  v_rework_second uuid;
  v_reinspection_second uuid;
  v_receipt uuid;
  v_warehouse uuid;
  v_movement uuid;
  v_material_product uuid;
  v_material_warehouse uuid;
  v_other_material_warehouse uuid;
  v_material_unit text;
  v_original_material_tx_count integer;
  v_currency text;
  v_cost_entry uuid;
  v_duplicate_cost uuid;
  v_cost_total numeric;
  v_wip_material numeric;
  v_wip_cost numeric;
  v_org uuid;
  v_branch uuid;
  v_product uuid;
  v_cost_center uuid;
  v_entry_cost_center uuid;
  v_entry_journal uuid;
  v_rework_cost_center uuid;
begin
  select ur.user_id into v_user
  from public.user_roles ur
  join public.roles r on r.id=ur.role_id
  where r.code='super_admin'
  limit 1;
  if v_user is null then raise exception 'QA super_admin user is required for this regression'; end if;
  perform set_config('request.jwt.claim.sub',v_user::text,true);

  -- Create an isolated internal production-order fixture; the enclosing transaction rolls it back.
  select branch_id into v_branch from public.user_branch_access where user_id=v_user order by branch_id limit 1;
  select organization_id into v_org from public.branches where id=v_branch;
  select id into v_product from public.products
  where organization_id=v_org and is_active and product_kind='finished_good'
  order by sku limit 1;
  if v_branch is null or v_org is null or v_product is null then
    raise exception 'QA branch and active finished-good product are required for the rollback fixture';
  end if;
  insert into public.production_orders(organization_id,branch_id,order_number,product_id,planned_quantity,status)
  values(v_org,v_branch,'QA-QUALITY-'||substr(replace(gen_random_uuid()::text,'-',''),1,12),v_product,2,'draft')
  returning id,planned_quantity into v_order,v_qty;

  select w.id into v_warehouse
  from public.warehouses w
  join public.production_orders o on o.branch_id=w.branch_id
  where o.id=v_order and w.warehouse_type='finished_goods' and w.is_active
  limit 1;
  if v_warehouse is null then raise exception 'No active finished-goods warehouse for the QA branch'; end if;

  select p.id,p.base_unit,org.base_currency,w.id,o.organization_id
  into v_material_product,v_material_unit,v_currency,v_material_warehouse,v_org
  from public.production_orders o
  join public.organizations org on org.id=o.organization_id
  join public.products p on p.organization_id=o.organization_id and p.is_active and p.product_kind='raw_material' and p.base_unit is not null
  join public.warehouses w on w.branch_id=o.branch_id and w.is_active
  where o.id=v_order
  order by p.created_at,w.code
  limit 1;
  if v_material_product is null or v_material_warehouse is null or v_material_unit is null then
    raise exception 'QA material product, unit and warehouse are required';
  end if;
  insert into public.cost_centers(organization_id,branch_id,code,name_ar,name_en,created_by)
  values(v_org,(select branch_id from public.production_orders where id=v_order),
    'QA-RW-'||substr(replace(gen_random_uuid()::text,'-',''),1,8),'مركز تكلفة إعادة التشغيل QA','QA Rework Cost Center',v_user)
  returning id into v_cost_center;

  -- Temporary QA-only posting accounts; this test is fully rolled back.
  insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance,allow_posting,is_active)
  select v_org,x.code,x.name_ar,x.name_en,x.account_type,x.normal_balance,true,true
  from (values
    ('1300','مخزون خامات QA','QA Raw Material Inventory','asset','debit'),
    ('1310','تحت التشغيل QA','QA Work in Process','asset','debit'),
    ('1320','إنتاج تام QA','QA Finished Goods','asset','debit'),
    ('2210','مستحقات QA','QA Accrued Costs','liability','credit')
  ) x(code,name_ar,name_en,account_type,normal_balance)
  where not exists(select 1 from public.chart_of_accounts a where a.organization_id=v_org and a.account_code=x.code);

  -- Seed temporary QA stock. This test is fully rolled back.
  insert into public.stock_movements(
    organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base
  )
  select o.organization_id,o.branch_id,v_material_warehouse,v_material_product,now(),'qa_rework_seed',
    10,0,5,v_user,10,v_material_unit,1
  from public.production_orders o where o.id=v_order;

  -- A deliberately different valuation in another warehouse must not affect this rework issue cost.
  select id into v_other_material_warehouse
  from public.warehouses where branch_id=(select branch_id from public.production_orders where id=v_order)
    and is_active and id<>v_material_warehouse order by code limit 1;
  if v_other_material_warehouse is not null then
    insert into public.stock_movements(
      organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base
    )
    select o.organization_id,o.branch_id,v_other_material_warehouse,v_material_product,now(),'qa_rework_seed_other_wh',
      10,0,100,v_user,10,v_material_unit,1
    from public.production_orders o where o.id=v_order;
  end if;
  select count(*) into v_original_material_tx_count
  from public.production_material_transactions where production_order_id=v_order;

  update public.production_orders set status='ready_to_receive' where id=v_order;
  v_no:='QA-REWORK-'||substr(replace(gen_random_uuid()::text,'-',''),1,8);

  v_inspection:=public.create_quality_inspection(
    'production_order',v_order,v_no||'-1',v_qty,'full','QA regression',now(),
    null,null,'transaction rollback test','[]'::jsonb
  );
  perform public.finalize_quality_inspection(v_inspection,0,v_qty,0,'regression: all quantity to rework');

  begin
    perform public.create_quality_inspection(
      'production_order',v_order,v_no||'-duplicate',1,'full','QA regression',
      now(),null,null,null,'[]'::jsonb
    );
    raise exception 'Duplicate initial inspection unexpectedly succeeded';
  exception when check_violation then null;
  end;

  select id into v_rework
  from public.production_rework_orders
  where source_inspection_id=v_inspection;
  if v_rework is null then raise exception 'Rework order was not created'; end if;
  perform public.set_quality_rework_cost_center(v_rework,v_cost_center);
  select cost_center_id into v_rework_cost_center from public.production_rework_orders where id=v_rework;
  if v_rework_cost_center is distinct from v_cost_center then raise exception 'Rework order cost center was not assigned'; end if;

  -- A partially reconciled material issue must prevent completion.
  perform public.record_quality_rework_materials(v_rework,jsonb_build_array(
    jsonb_build_object('reference_code',v_no||'-ISSUE-A','movement_type','issued','product_id',v_material_product,
      'quantity',0.75,'warehouse_id',v_material_warehouse),
    jsonb_build_object('reference_code',v_no||'-ISSUE-B','movement_type','issued','product_id',v_material_product,
      'quantity',1.25,'warehouse_id',v_material_warehouse)
  ));
  begin
    perform public.complete_quality_rework(v_rework,'should not complete with unaccounted materials');
    raise exception 'Rework unexpectedly completed with unaccounted issued materials';
  exception when check_violation then null;
  end;

  perform public.record_quality_rework_materials(v_rework,jsonb_build_array(
    jsonb_build_object('reference_code',v_no||'-RETURN','movement_type','returned','product_id',v_material_product,
      'quantity',0.5,'warehouse_id',v_material_warehouse),
    jsonb_build_object('reference_code',v_no||'-CONSUMED','movement_type','consumed','product_id',v_material_product,
      'quantity',1)
  ));
  begin
    perform public.record_quality_rework_materials(v_rework,jsonb_build_array(
      jsonb_build_object('reference_code',v_no||'-OVERRETURN','movement_type','returned','product_id',v_material_product,
        'quantity',0.6,'warehouse_id',v_material_warehouse)
    ));
    raise exception 'Rework unexpectedly returned more than the remaining unaccounted material';
  exception when check_violation then null;
  end;
  begin
    perform public.complete_quality_rework(v_rework,'should not complete with a partial material balance');
    raise exception 'Rework unexpectedly completed with a partial material balance';
  exception when check_violation then null;
  end;
  perform public.record_quality_rework_materials(v_rework,jsonb_build_array(
    jsonb_build_object('reference_code',v_no||'-WASTE','movement_type','waste','product_id',v_material_product,
      'quantity',0.5)
  ));

  if exists(select 1 from public.quality_rework_material_transactions
    where rework_order_id=v_rework and movement_type='issued' and unit_cost<>5) then
    raise exception 'Rework issue valuation included stock from another warehouse';
  end if;
  if (select count(*) from public.production_material_transactions where production_order_id=v_order)
    is distinct from v_original_material_tx_count then
    raise exception 'Rework material movement double-consumed the original production BOM';
  end if;

  select cost_center_id into v_rework_cost_center from public.production_rework_orders where id=v_rework;
  if v_rework_cost_center is distinct from v_cost_center then raise exception 'Rework cost center changed during material transactions'; end if;

  select id into v_cost_entry
  from (select public.add_quality_rework_cost(v_rework,v_no||'-COST','QA repair labor',50,v_currency,1,current_date) as id) x;
  select public.add_quality_rework_cost(v_rework,v_no||'-COST','QA repair labor',50,v_currency,1,current_date)
    into v_duplicate_cost;
  if v_cost_entry is distinct from v_duplicate_cost then raise exception 'Rework cost idempotency failed'; end if;
  select additional_cost_base into v_cost_total from public.production_rework_orders where id=v_rework;
  if v_cost_total<>50 then raise exception 'Rework cost was applied more than once or not rolled up: %',v_cost_total; end if;
  if exists(select 1 from public.quality_rework_material_transactions t join public.production_rework_orders rw on rw.id=t.rework_order_id
    where t.rework_order_id=v_rework and t.branch_id<>rw.branch_id) then raise exception 'Rework material branch scope is inconsistent'; end if;
  if exists(select 1 from public.production_cost_entries c join public.production_orders o on o.id=c.production_order_id
    where c.production_rework_order_id=v_rework and c.branch_id<>o.branch_id) then raise exception 'Rework production cost branch scope is inconsistent'; end if;
  select cost_center_id,journal_id into v_entry_cost_center,v_entry_journal from public.production_cost_entries where id=v_cost_entry;
  if v_entry_cost_center is distinct from v_cost_center or v_entry_journal is null then
    raise exception 'Rework cost entry cost center/journal mismatch: expected %, actual %, journal %',v_cost_center,v_entry_cost_center,v_entry_journal;
  end if;
  if exists(select 1 from public.stock_movements sm join public.journal_lines jl on jl.journal_id=sm.journal_id
    where sm.production_rework_order_id=v_rework and jl.cost_center_id is distinct from v_cost_center) then
    raise exception 'Rework material journal lines did not inherit the cost center';
  end if;
  if exists(select 1 from public.journal_lines jl where jl.journal_id=(select journal_id from public.production_cost_entries where id=v_cost_entry)
    and jl.cost_center_id is distinct from v_cost_center) then
    raise exception 'Rework cost journal lines did not inherit the cost center';
  end if;
  begin
    perform public.set_quality_rework_cost_center(v_rework,null);
    raise exception 'Cost center unexpectedly changed after material/cost entry';
  exception when sqlstate '22023' then null;
  end;
  if (select count(*) from public.quality_rework_material_transactions where rework_order_id=v_rework)<>5 then
    raise exception 'Expected five rework material ledger entries';
  end if;
  if (select count(*) from public.stock_movements where production_rework_order_id=v_rework and journal_id is not null)<>3 then
    raise exception 'Rework issue and return movements were not journaled and linked';
  end if;
  select coalesce(sum(jl.debit-jl.credit),0) into v_wip_material
  from public.stock_movements sm join public.journal_lines jl on jl.journal_id=sm.journal_id
  where sm.production_rework_order_id=v_rework and jl.account_code='1310';
  if v_wip_material<>7.5 then raise exception 'Rework material WIP journal amount is incorrect: %',v_wip_material; end if;
  select coalesce(sum(debit-credit),0) into v_wip_cost
  from public.journal_lines where journal_id=(select journal_id from public.production_cost_entries where id=v_cost_entry)
    and account_code='1310';
  if v_wip_cost<>50 then raise exception 'Rework additional cost was not posted once to WIP: %',v_wip_cost; end if;

  perform public.complete_quality_rework(v_rework,'QA regression repair completed');
  v_reinspection:=public.create_quality_inspection(
    'production_order',v_order,v_no||'-2',v_qty,'reinspection','QA regression',
    now(),v_inspection,v_rework,'rollback reinspection','[]'::jsonb
  );
  -- First reinspection detects a recurring defect and sends the same units through a second repair loop.
  perform public.finalize_quality_inspection(v_reinspection,0,v_qty,0,'regression: second repair required');
  select id into v_rework_second
  from public.production_rework_orders
  where source_inspection_id=v_reinspection;
  if v_rework_second is null then raise exception 'Second rework order was not created from reinspection'; end if;

  perform public.complete_quality_rework(v_rework_second,'QA regression second repair completed');
  v_reinspection_second:=public.create_quality_inspection(
    'production_order',v_order,v_no||'-3',v_qty,'reinspection','QA regression',
    now(),v_reinspection,v_rework_second,'second rollback reinspection','[]'::jsonb
  );
  perform public.finalize_quality_inspection(v_reinspection_second,v_qty,0,0,'regression: accepted after second repair');

  v_receipt:=public.receive_production_output(
    v_order,v_warehouse,v_qty,v_qty,0,current_date,'QA rollback integration test'
  );
  select stock_movement_id into v_movement
  from public.production_receipts where id=v_receipt;
  if v_movement is null then raise exception 'Accepted receipt did not create a stock movement'; end if;
  if not exists(
    select 1 from public.quality_receipt_links
    where inspection_id=v_reinspection_second and receipt_id=v_receipt
  ) then raise exception 'Quality inspection was not linked to its receipt'; end if;

  begin
    perform public.receive_production_output(
      v_order,v_warehouse,v_qty,v_qty,0,current_date,'duplicate receipt regression'
    );
    raise exception 'Duplicate receipt unexpectedly succeeded';
  exception when check_violation then null;
  end;
end $$;

rollback;
