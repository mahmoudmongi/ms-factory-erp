-- QA-only regression: subcontract quality rework materials and additional costs.
-- The test creates temporary QA records and rolls everything back.
begin;
do $$
declare
 v_user uuid;v_org uuid;v_branch uuid;v_job uuid;v_product uuid;v_unit text;v_material uuid;v_material_unit text;v_warehouse uuid;
 v_party uuid;v_currency text;v_no text;v_inspection uuid;v_rework uuid;v_reinspection uuid;
 v_cost uuid;v_cost_again uuid;v_cost_total numeric;v_wip_material numeric;v_wip_cost numeric;v_cost_center uuid;
begin
 select ur.user_id into v_user from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code='super_admin' limit 1;
 if v_user is null then raise exception 'QA super_admin user is required'; end if;
 perform set_config('request.jwt.claim.sub',v_user::text,true);

 select o.id,o.base_currency,b.id into v_org,v_currency,v_branch
 from public.organizations o join public.branches b on b.organization_id=o.id where b.is_active order by b.code limit 1;
 select id into v_party from public.parties where organization_id=v_org and is_active limit 1;
 select id,base_unit into v_product,v_unit from public.products where organization_id=v_org and is_active and product_kind='finished_good' and base_unit is not null limit 1;
 select id,base_unit into v_material,v_material_unit from public.products where organization_id=v_org and is_active and product_kind='raw_material' and base_unit is not null limit 1;
 select id into v_warehouse from public.warehouses where branch_id=v_branch and is_active limit 1;
 if v_org is null or v_party is null or v_product is null or v_unit is null or v_material is null or v_material_unit is null or v_warehouse is null then
  raise exception 'QA organization, party, product and warehouse are required';
 end if;

 insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance,allow_posting,is_active)
 select v_org,x.code,x.name_ar,x.name_en,x.account_type,x.normal_balance,true,true
 from (values
  ('1300','مخزون خامات QA','QA Raw Material Inventory','asset','debit'),
  ('1310','تحت التشغيل QA','QA Work in Process','asset','debit'),
  ('2210','مستحقات QA','QA Accrued Costs','liability','credit')
 ) x(code,name_ar,name_en,account_type,normal_balance)
 where not exists(select 1 from public.chart_of_accounts a where a.organization_id=v_org and a.account_code=x.code);

 -- Exercise subcontract rework with an isolated quality role, not inherited admin permissions.
 delete from public.user_module_access
 where user_id=v_user and module_code in ('quality','production','subcontracting','inventory','accounting');
 delete from public.user_roles where user_id=v_user;
 insert into public.user_roles(user_id,role_id)
 select v_user,id from public.roles where code='quality_supervisor';
 if private.has_permission('production.manage',v_branch)
   or private.has_permission('subcontracting.manage',v_branch)
   or private.has_permission('accounting.journal.post',v_branch)
   or private.has_permission('inventory.move',v_branch) then
  raise exception 'Quality Supervisor unexpectedly retains unrelated write permissions';
 end if;
 v_no:='QA-SUB-REWORK-'||substr(replace(gen_random_uuid()::text,'-',''),1,8);
 insert into public.subcontract_jobs(organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,status)
 values(v_org,v_branch,v_no,v_party,v_product,4,'draft') returning id into v_job;

 insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
  quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
 values(v_org,v_branch,v_warehouse,v_material,now(),'qa_rework_seed',10,0,4,v_user,10,v_material_unit,1);

 insert into public.cost_centers(organization_id,branch_id,code,name_ar,name_en,created_by)
 values(v_org,v_branch,'QA-SUB-RW-'||substr(replace(gen_random_uuid()::text,'-',''),1,8),'مركز تكلفة تشغيل لدى الغير QA','QA Subcontract Rework Cost Center',v_user)
 returning id into v_cost_center;

 v_inspection:=public.create_quality_inspection('subcontract_job',v_job,v_no||'-QI1',4,'full','QA subcontract inspector',now(),
  null,null,'QA subcontract rework regression','[]'::jsonb);
 perform public.finalize_quality_inspection(v_inspection,0,4,0,'all units require rework');
 select id into v_rework from public.production_rework_orders where source_inspection_id=v_inspection;
 if v_rework is null then raise exception 'Subcontract rework order was not created'; end if;
 perform public.set_quality_rework_cost_center(v_rework,v_cost_center);

 perform public.record_quality_rework_materials(v_rework,jsonb_build_array(
  jsonb_build_object('reference_code',v_no||'-ISSUE','movement_type','issued','product_id',v_material,'quantity',2,'warehouse_id',v_warehouse),
  jsonb_build_object('reference_code',v_no||'-RETURN','movement_type','returned','product_id',v_material,'quantity',0.25,'warehouse_id',v_warehouse),
  jsonb_build_object('reference_code',v_no||'-USED','movement_type','consumed','product_id',v_material,'quantity',1.25),
  jsonb_build_object('reference_code',v_no||'-WASTE','movement_type','waste','product_id',v_material,'quantity',0.5)
 ));
 select public.add_quality_rework_cost(v_rework,v_no||'-COST','Subcontract repair service',25,v_currency,1,current_date) into v_cost;
 select public.add_quality_rework_cost(v_rework,v_no||'-COST','Subcontract repair service',25,v_currency,1,current_date) into v_cost_again;
 if v_cost is distinct from v_cost_again then raise exception 'Subcontract rework cost idempotency failed'; end if;
 select additional_cost_base into v_cost_total from public.production_rework_orders where id=v_rework;
 if v_cost_total<>25 then raise exception 'Subcontract rework cost was not rolled up exactly once: %',v_cost_total; end if;
 if exists(select 1 from public.quality_rework_material_transactions t join public.production_rework_orders rw on rw.id=t.rework_order_id
   where t.rework_order_id=v_rework and t.branch_id<>rw.branch_id) then raise exception 'Subcontract rework material branch scope is inconsistent'; end if;
 if exists(select 1 from public.subcontract_job_costs c join public.subcontract_jobs j on j.id=c.subcontract_job_id
   where c.production_rework_order_id=v_rework and c.branch_id<>j.branch_id) then raise exception 'Subcontract rework cost branch scope is inconsistent'; end if;
 if not exists(select 1 from public.subcontract_job_costs where id=v_cost and production_rework_order_id=v_rework
  and cost_center_id=v_cost_center and journal_id is not null) then
  raise exception 'Subcontract rework cost was not linked to job costs, cost center and journal';
 end if;
 if exists(select 1 from public.stock_movements sm join public.journal_lines jl on jl.journal_id=sm.journal_id
  where sm.production_rework_order_id=v_rework and jl.cost_center_id is distinct from v_cost_center) then
  raise exception 'Subcontract rework material journals did not inherit the cost center';
 end if;
 if exists(select 1 from public.journal_lines jl where jl.journal_id=(select journal_id from public.subcontract_job_costs where id=v_cost)
  and jl.cost_center_id is distinct from v_cost_center) then
  raise exception 'Subcontract rework cost journal did not inherit the cost center';
 end if;
 begin
  perform public.set_quality_rework_cost_center(v_rework,null);
  raise exception 'Subcontract cost center unexpectedly changed after material/cost entry';
 exception when sqlstate '22023' then null;
 end;
 if (select count(*) from public.stock_movements where production_rework_order_id=v_rework and journal_id is not null)<>2 then
  raise exception 'Subcontract rework stock issue/return was not journaled';
 end if;
 select coalesce(sum(jl.debit-jl.credit),0) into v_wip_material
 from public.stock_movements sm join public.journal_lines jl on jl.journal_id=sm.journal_id
 where sm.production_rework_order_id=v_rework and jl.account_code='1310';
 if v_wip_material<>7 then raise exception 'Subcontract rework material WIP amount is incorrect: %',v_wip_material; end if;
 select coalesce(sum(debit-credit),0) into v_wip_cost
 from public.journal_lines where journal_id=(select journal_id from public.subcontract_job_costs where id=v_cost)
  and account_code='1310';
 if v_wip_cost<>25 then raise exception 'Subcontract rework cost was not posted once to WIP: %',v_wip_cost; end if;
 perform public.complete_quality_rework(v_rework,'Subcontract rework completed');
 v_reinspection:=public.create_quality_inspection('subcontract_job',v_job,v_no||'-QI2',4,'reinspection','QA subcontract inspector',now(),
  v_inspection,v_rework,'Subcontract reinspection','[]'::jsonb);
 perform public.finalize_quality_inspection(v_reinspection,4,0,0,'accepted after repair');
 if not exists(select 1 from public.production_rework_orders where id=v_rework and reinspection_id=v_reinspection and status='completed') then
  raise exception 'Subcontract reinspection was not linked to completed rework';
 end if;
end $$;
rollback;
