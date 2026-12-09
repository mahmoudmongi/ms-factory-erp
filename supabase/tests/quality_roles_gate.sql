-- QA-only regression for separation of quality inspection, approval and rework duties.
begin;
do $qa$
declare
 v_user uuid;v_branch uuid;v_org uuid;v_order uuid;v_inspection uuid;v_rework uuid;v_qty numeric;
 v_access record;v_role uuid;v_no text;v_product uuid;v_subcontractor uuid;v_subcontract_job uuid;v_cost_center uuid;v_module_level text;v_material_product uuid;v_unit text;v_warehouse uuid;v_currency text;v_cost_entry uuid;
begin
 select ur.user_id into v_user from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code='super_admin' limit 1;
 select branch_id into v_branch from public.user_branch_access where user_id=v_user limit 1;
 select organization_id into v_org from public.branches where id=v_branch;
 perform set_config('app.test.branch_id',v_branch::text,true);
 perform set_config('app.test.organization_id',v_org::text,true);
 select id into v_product from public.products where organization_id=v_org and is_active and product_kind='finished_good' order by sku limit 1;
 select id,base_unit into v_material_product,v_unit from public.products where organization_id=v_org and is_active and product_kind='raw_material' and base_unit is not null limit 1;
 select id into v_warehouse from public.warehouses where branch_id=v_branch and is_active limit 1;
 select base_currency into v_currency from public.organizations where id=v_org;
 insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance,allow_posting,is_active)
 select v_org,x.code,x.name_ar,x.name_en,x.account_type,x.normal_balance,true,true from (values
 ('1300','QA raw materials','QA Raw Materials','asset','debit'),
 ('1310','QA work in process','QA Work in Process','asset','debit'),
 ('2210','QA accrued costs','QA Accrued Costs','liability','credit')
 ) x(code,name_ar,name_en,account_type,normal_balance)
 where not exists(select 1 from public.chart_of_accounts a where a.organization_id=v_org and a.account_code=x.code);
 select id into v_subcontractor from public.parties where organization_id=v_org limit 1;
 insert into public.subcontract_jobs(organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity)
 values(v_org,v_branch,'QA-ROLE-SUB-'||substr(replace(gen_random_uuid()::text,'-',''),1,8),v_subcontractor,v_product,1)
 returning id into v_subcontract_job;
 insert into public.cost_centers(organization_id,branch_id,code,name_ar,name_en,created_by)
 values(v_org,v_branch,'QA-ROLE-CC-'||substr(replace(gen_random_uuid()::text,'-',''),1,8),'مركز جودة QA','QA Quality Cost Center',v_user)
 returning id into v_cost_center;
 perform set_config('app.test.subcontract_job_id',v_subcontract_job::text,true);
 perform set_config('app.test.cost_center_id',v_cost_center::text,true);
 if v_user is null or v_branch is null or v_org is null or v_product is null or v_material_product is null or v_warehouse is null then
  raise exception 'QA user, branch, finished-good product, material and warehouse are required';
 end if;
 -- This isolated order exists only inside the rollback-only regression transaction.
 insert into public.production_orders(organization_id,branch_id,order_number,product_id,planned_quantity,status)
 values(v_org,v_branch,'QA-ROLE-PROD-'||substr(replace(gen_random_uuid()::text,'-',''),1,12),v_product,2,'draft')
 returning id,planned_quantity into v_order,v_qty;
 perform set_config('app.test.production_order_id',v_order::text,true);
 perform set_config('request.jwt.claim.sub',v_user::text,true);
 -- Ensure this test is genuinely isolated from the super-admin user's saved module overrides.
 delete from public.user_module_access
 where user_id=v_user and module_code in ('quality','production','subcontracting','inventory','accounting');
 update public.production_orders set status='ready_to_receive' where id=v_order;
 delete from public.user_module_access where user_id=v_user and module_code='quality';
 delete from public.user_roles where user_id=v_user;
 select id into v_role from public.roles where code='quality_inspector';
 insert into public.user_roles(user_id,role_id) values(v_user,v_role);
 select * into v_access from public.get_my_quality_access(v_branch);
 if not v_access.can_view or not v_access.can_inspect or v_access.can_approve or v_access.can_rework or not v_access.can_manage_catalog then
  raise exception 'Quality Inspector permission matrix is incorrect: %',row_to_json(v_access);
 end if;
 v_no:='QA-ROLE-'||substr(replace(gen_random_uuid()::text,'-',''),1,8);
 v_inspection:=public.create_quality_inspection('production_order',v_order,v_no,1,'full','QA role test',now(),null,null,'quality inspector creates draft','[]'::jsonb);
 begin
  perform public.finalize_quality_inspection(v_inspection,1,0,0,'inspector cannot approve');
  raise exception 'Quality Inspector unexpectedly finalized an inspection';
 exception when insufficient_privilege then null;
 end;
 delete from public.user_roles where user_id=v_user;
 select id into v_role from public.roles where code='quality_supervisor';
 insert into public.user_roles(user_id,role_id) values(v_user,v_role);
 select * into v_access from public.get_my_quality_access(v_branch);
 if not v_access.can_view or not v_access.can_inspect or not v_access.can_approve or not v_access.can_rework or not v_access.can_manage_catalog then
  raise exception 'Quality Supervisor permission matrix is incorrect: %',row_to_json(v_access);
 end if;
 if private.has_permission('production.manage',v_branch)
   or private.has_permission('subcontracting.manage',v_branch)
   or private.has_permission('accounting.journal.post',v_branch)
   or private.has_permission('inventory.move',v_branch) then
  raise exception 'Quality Supervisor test user unexpectedly retains production, subcontracting, inventory or accounting write permissions';
 end if;
 select access_level into v_module_level from public.get_my_module_access(v_branch) where module_code='quality';
 if v_module_level<>'write' then raise exception 'Quality Supervisor module access should be write, got %',v_module_level; end if;
 delete from public.user_roles where user_id=v_user;
 select id into v_role from public.roles where code='production';
 insert into public.user_roles(user_id,role_id) values(v_user,v_role);
 select * into v_access from public.get_my_quality_access(v_branch);
 if not v_access.can_view or v_access.can_inspect or v_access.can_approve or v_access.can_rework then
  raise exception 'Production role should have read-only quality access: %',row_to_json(v_access);
 end if;
 select access_level into v_module_level from public.get_my_module_access(v_branch) where module_code='quality';
 if v_module_level<>'read' then raise exception 'Production role quality module access should be read, got %',v_module_level; end if;
 delete from public.user_roles where user_id=v_user;
 select id into v_role from public.roles where code='quality_supervisor';
 insert into public.user_roles(user_id,role_id) values(v_user,v_role);
 perform public.finalize_quality_inspection(v_inspection,0,1,0,'supervisor approves rework');
 select id into v_rework from public.production_rework_orders where source_inspection_id=v_inspection;
 if v_rework is null then raise exception 'Supervisor approval did not create a rework order'; end if;
 perform public.set_quality_rework_cost_center(v_rework,v_cost_center);
 insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
  quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
 values(v_org,v_branch,v_warehouse,v_material_product,now(),'qa_rework_seed',10,0,5,v_user,10,v_unit,1);
 perform public.record_quality_rework_materials(v_rework,jsonb_build_array(
  jsonb_build_object('reference_code',v_no||'-ISSUE','movement_type','issued','product_id',v_material_product,'quantity',1,'warehouse_id',v_warehouse),
  jsonb_build_object('reference_code',v_no||'-USED','movement_type','consumed','product_id',v_material_product,'quantity',1)
 ));
 select public.add_quality_rework_cost(v_rework,v_no||'-COST','Supervisor rework cost',10,v_currency,1,current_date) into v_cost_entry;
 perform public.complete_quality_rework(v_rework,'supervisor completed rework');
 v_inspection:=public.create_quality_inspection('production_order',v_order,v_no||'-REINSPECT',1,'reinspection','QA supervisor',now(),v_inspection,v_rework,'supervisor reinspection','[]'::jsonb);
 perform public.finalize_quality_inspection(v_inspection,1,0,0,'rework accepted');
 perform set_config('app.test.rework_id',v_rework::text,true);
 perform set_config('app.test.cost_entry_id',v_cost_entry::text,true);
end
$qa$;

set local role authenticated;
do $qa$
begin
 if not exists(select 1 from public.production_orders where id=current_setting('app.test.production_order_id')::uuid) then
  raise exception 'Quality role cannot read source production orders';
 end if;
 if not exists(select 1 from public.subcontract_jobs where id=current_setting('app.test.subcontract_job_id')::uuid) then
  raise exception 'Quality role cannot read subcontract jobs';
 end if;
 if not exists(select 1 from public.products where organization_id=current_setting('app.test.organization_id')::uuid) then
  raise exception 'Quality role cannot read products';
 end if;
 if not exists(select 1 from public.warehouses where branch_id=current_setting('app.test.branch_id')::uuid) then
  raise exception 'Quality role cannot read warehouses';
 end if;
 if not exists(select 1 from public.cost_centers where id=current_setting('app.test.cost_center_id')::uuid) then
  raise exception 'Quality role cannot read cost centers';
 end if;
 if exists(select 1 from public.production_cost_entries where production_rework_order_id is null) then
  raise exception 'Quality role can read unrelated production cost entries';
 end if;
 if not exists(select 1 from public.production_cost_entries where id=current_setting('app.test.cost_entry_id')::uuid) then
  raise exception 'Quality role cannot read linked rework cost entry';
 end if;
 if not exists(select 1 from public.quality_rework_material_transactions where rework_order_id=current_setting('app.test.rework_id')::uuid) then
  raise exception 'Quality role cannot read rework material ledger';
 end if;
end
$qa$;
rollback;
