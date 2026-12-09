-- QA-only regression: a partial receipt of a production order must not block
-- rework materials/costs for a later, still-unreceived inspection quantity.
begin;
do $$
declare
 v_user uuid;v_order uuid;v_planned numeric;v_org uuid;v_branch uuid;v_product uuid;v_currency text;
 v_fg_warehouse uuid;v_material_warehouse uuid;v_material uuid;v_unit text;v_inspection uuid;v_rework uuid;
 v_reinspection uuid;v_receipt uuid;v_cost uuid;v_number text;
begin
 select ur.user_id into v_user from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code='super_admin' limit 1;
 if v_user is null then raise exception 'QA super_admin user is required'; end if;
 perform set_config('request.jwt.claim.sub',v_user::text,true);
 select branch_id into v_branch from public.user_branch_access where user_id=v_user order by branch_id limit 1;
 select organization_id into v_org from public.branches where id=v_branch;
 select id into v_product from public.products
 where organization_id=v_org and is_active and product_kind='finished_good' order by sku limit 1;
 if v_user is null or v_branch is null or v_org is null or v_product is null then
  raise exception 'QA super-admin, branch and active finished-good product are required';
 end if;
 insert into public.production_orders(organization_id,branch_id,order_number,product_id,planned_quantity,status)
 values(v_org,v_branch,'QA-PARTIAL-'||substr(replace(gen_random_uuid()::text,'-',''),1,12),v_product,2,'draft')
 returning id,planned_quantity into v_order,v_planned;
 select base_currency into v_currency from public.organizations where id=v_org;
 select id into v_fg_warehouse from public.warehouses where branch_id=v_branch and is_active and warehouse_type='finished_goods' limit 1;
 select id into v_material_warehouse from public.warehouses where branch_id=v_branch and is_active and warehouse_type='raw_materials' limit 1;
 select id,base_unit into v_material,v_unit from public.products where organization_id=v_org and is_active and product_kind='raw_material' and base_unit is not null limit 1;
 if v_fg_warehouse is null or v_material_warehouse is null or v_material is null then raise exception 'QA warehouses and raw material are required'; end if;
 insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance,allow_posting,is_active)
 select v_org,x.code,x.name_ar,x.name_en,x.account_type,x.normal_balance,true,true
 from (values
  ('1300','مخزون خامات QA','QA Raw Material Inventory','asset','debit'),
  ('1310','تحت التشغيل QA','QA Work in Process','asset','debit'),
  ('1320','إنتاج تام QA','QA Finished Goods','asset','debit'),
  ('2210','مستحقات QA','QA Accrued Costs','liability','credit')
 ) x(code,name_ar,name_en,account_type,normal_balance)
 where not exists(select 1 from public.chart_of_accounts a where a.organization_id=v_org and a.account_code=x.code);
 update public.production_orders set status='ready_to_receive' where id=v_order;
 v_number:='QA-PARTIAL-REWORK-'||substr(replace(gen_random_uuid()::text,'-',''),1,8);
 v_inspection:=public.create_quality_inspection('production_order',v_order,v_number||'-QI1',1,'full','QA inspector',now(),null,null,'partial receipt first inspection','[]'::jsonb);
 perform public.finalize_quality_inspection(v_inspection,1,0,0,'first unit accepted');
 perform public.receive_production_output(v_order,v_fg_warehouse,1,1,0,current_date,'QA partial receipt before remaining rework');
 v_inspection:=public.create_quality_inspection('production_order',v_order,v_number||'-QI2',v_planned-1,'full','QA inspector',now(),null,null,'remaining units require rework','[]'::jsonb);
 perform public.finalize_quality_inspection(v_inspection,0,v_planned-1,0,'remaining quantity requires rework');
 select id into v_rework from public.production_rework_orders where source_inspection_id=v_inspection;
 if v_rework is null then raise exception 'Rework order for remaining quantity was not created'; end if;
 insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
  quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
 values(v_org,v_branch,v_material_warehouse,v_material,now(),'qa_rework_seed',10,0,5,v_user,10,v_unit,1);
 perform public.record_quality_rework_materials(v_rework,jsonb_build_array(
  jsonb_build_object('reference_code',v_number||'-ISSUE','movement_type','issued','product_id',v_material,'quantity',1,'warehouse_id',v_material_warehouse),
  jsonb_build_object('reference_code',v_number||'-USED','movement_type','consumed','product_id',v_material,'quantity',1)
 ));
 select public.add_quality_rework_cost(v_rework,v_number||'-COST','Partial receipt rework cost',10,v_currency,1,current_date) into v_cost;
 if not exists(select 1 from public.production_cost_entries where id=v_cost and production_rework_order_id=v_rework and branch_id=v_branch and journal_id is not null) then
  raise exception 'Rework cost for remaining quantity was not posted after partial receipt';
 end if;
 perform public.complete_quality_rework(v_rework,'remaining quantity repaired');
 v_reinspection:=public.create_quality_inspection('production_order',v_order,v_number||'-QI3',v_planned-1,'reinspection','QA inspector',now(),v_inspection,v_rework,'remaining quantity reinspection','[]'::jsonb);
 perform public.finalize_quality_inspection(v_reinspection,v_planned-1,0,0,'remaining quantity accepted after rework');
 if not exists(select 1 from public.production_rework_orders where id=v_rework and reinspection_id=v_reinspection and status='completed') then
  raise exception 'Remaining quantity reinspection was not linked';
 end if;
end $$;
rollback;
