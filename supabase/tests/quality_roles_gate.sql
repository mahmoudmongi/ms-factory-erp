-- QA-only regression for separation of quality inspection, approval and rework duties.
begin;
do $qa$
declare
 v_user uuid;v_branch uuid;v_org uuid;v_order uuid;v_inspection uuid;v_rework uuid;v_qty numeric;
 v_access record;v_role uuid;v_no text;v_product uuid;v_subcontractor uuid;v_subcontract_job uuid;v_cost_center uuid;v_module_level text;
begin
 select ur.user_id into v_user from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code='super_admin' limit 1;
 select branch_id into v_branch from public.user_branch_access where user_id=v_user limit 1;
 select organization_id into v_org from public.branches where id=v_branch;
 perform set_config('app.test.branch_id',v_branch::text,true);
 perform set_config('app.test.organization_id',v_org::text,true);
 select id into v_product from public.products where organization_id=v_org and is_active limit 1;
 select id into v_subcontractor from public.parties where organization_id=v_org limit 1;
 insert into public.subcontract_jobs(organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity)
 values(v_org,v_branch,'QA-ROLE-SUB-'||substr(replace(gen_random_uuid()::text,'-',''),1,8),v_subcontractor,v_product,1)
 returning id into v_subcontract_job;
 insert into public.cost_centers(organization_id,branch_id,code,name_ar,name_en,created_by)
 values(v_org,v_branch,'QA-ROLE-CC-'||substr(replace(gen_random_uuid()::text,'-',''),1,8),'مركز جودة QA','QA Quality Cost Center',v_user)
 returning id into v_cost_center;
 perform set_config('app.test.subcontract_job_id',v_subcontract_job::text,true);
 perform set_config('app.test.cost_center_id',v_cost_center::text,true);
 select id,planned_quantity into v_order,v_qty from public.production_orders
 where branch_id=v_branch and planned_quantity>=2 and status='draft'
 order by created_at limit 1;
 if v_user is null or v_branch is null or v_order is null then raise exception 'QA user, branch and ready production order are required'; end if;
 perform set_config('app.test.production_order_id',v_order::text,true);
 perform set_config('request.jwt.claim.sub',v_user::text,true);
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
 perform public.set_quality_rework_cost_center(v_rework,null);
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
end
$qa$;
rollback;
