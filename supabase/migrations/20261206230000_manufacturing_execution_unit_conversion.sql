-- Let operators enter material reconciliation in the BOM / subcontract planning unit.
-- All stored stock and costing quantities remain in the product base unit.
alter table public.production_material_transactions
  add column if not exists entered_quantity numeric(20,6) not null default 0,
  add column if not exists source_unit_code text references public.units_of_measure(code),
  add column if not exists conversion_to_base numeric(20,8) not null default 1;
alter table public.subcontract_job_material_transactions
  add column if not exists entered_quantity numeric(20,6) not null default 0,
  add column if not exists source_unit_code text references public.units_of_measure(code),
  add column if not exists conversion_to_base numeric(20,8) not null default 1;

update public.production_material_transactions
set entered_quantity=quantity,source_unit_code=unit_code,conversion_to_base=1
where source_unit_code is null;
update public.subcontract_job_material_transactions
set entered_quantity=quantity,source_unit_code=unit_code,conversion_to_base=1
where source_unit_code is null;

alter table public.production_material_transactions alter column source_unit_code set not null;
alter table public.subcontract_job_material_transactions alter column source_unit_code set not null;

do $$
begin
 if not exists(select 1 from pg_constraint where conname='production_material_transactions_conversion_positive') then
  alter table public.production_material_transactions add constraint production_material_transactions_conversion_positive check(conversion_to_base>0);
 end if;
 if not exists(select 1 from pg_constraint where conname='subcontract_material_transactions_conversion_positive') then
  alter table public.subcontract_job_material_transactions add constraint subcontract_material_transactions_conversion_positive check(conversion_to_base>0);
 end if;
end $$;

create or replace function private.issue_production_materials_impl(p_order_id uuid,p_warehouse_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_order public.production_orders%rowtype;v_mat public.production_order_materials%rowtype;v_qty numeric;v_available numeric;v_cost numeric;
 v_movement_id uuid;v_key text;v_factor numeric;v_source_unit text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id) or not private.has_permission('inventory.move',v_order.branch_id) then
  raise exception 'You do not have permission to issue production materials' using errcode='42501'; end if;
 if v_order.status not in ('released','in_progress') then raise exception 'Production order is not ready for material issue' using errcode='22023'; end if;
 if not exists(select 1 from public.warehouses w where w.id=p_warehouse_id and w.branch_id=v_order.branch_id and w.is_active) then
  raise exception 'Issue warehouse is invalid for this branch' using errcode='22023'; end if;
 for v_mat in select * from public.production_order_materials where production_order_id=p_order_id and issued_quantity<planned_quantity for update loop
  v_qty:=v_mat.planned_quantity-v_mat.issued_quantity;v_factor:=coalesce(v_mat.conversion_to_base,1);v_source_unit:=coalesce(v_mat.source_unit_code,v_mat.unit_code);
  if v_factor<=0 then raise exception 'Production material conversion must be positive' using errcode='23514'; end if;
  v_key:=p_warehouse_id::text||':'||v_mat.material_product_id::text||':'||coalesce(v_mat.variant_id::text,'');
  perform pg_advisory_xact_lock(hashtextextended(v_key,0));
  select coalesce(sum(quantity_in-quantity_out),0) into v_available from public.stock_movements
   where warehouse_id=p_warehouse_id and product_id=v_mat.material_product_id and variant_id is not distinct from v_mat.variant_id;
  if v_available<v_qty then raise exception 'Insufficient stock for production material %: available %, required %',v_mat.material_product_id,v_available,v_qty using errcode='23514'; end if;
  select case when coalesce(sum(quantity_in-quantity_out),0)>0 then greatest(0,
   sum((quantity_in-quantity_out)*unit_cost)/sum(quantity_in-quantity_out)) else 0 end into v_cost
   from public.stock_movements where warehouse_id=p_warehouse_id and product_id=v_mat.material_product_id and variant_id is not distinct from v_mat.variant_id;
  insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
   quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,production_order_id,production_order_material_id)
  values(v_order.organization_id,v_order.branch_id,p_warehouse_id,v_mat.material_product_id,v_mat.variant_id,now(),'production_issue',
   0,v_qty,v_cost,auth.uid(),v_qty/v_factor,v_source_unit,v_factor,p_order_id,v_mat.id) returning id into v_movement_id;
  insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,
   quantity,unit_code,entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
  values(p_order_id,v_mat.id,'issued',v_mat.material_product_id,v_mat.variant_id,v_qty,v_mat.unit_code,v_qty/v_factor,v_source_unit,v_factor,
   v_cost,p_warehouse_id,v_movement_id,current_date,auth.uid());
  update public.production_order_materials set issued_quantity=issued_quantity+v_qty,unit_cost=v_cost where id=v_mat.id;
 end loop;
 update public.production_orders set status='in_progress' where id=p_order_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),'production_materials.issued','production_orders',p_order_id,
 jsonb_build_object('warehouse_id',p_warehouse_id));
end $$;

create or replace function private.record_production_material_usage_impl(p_order_id uuid,p_lines jsonb)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_order public.production_orders%rowtype;v_line jsonb;v_mat public.production_order_materials%rowtype;
 v_consumed numeric;v_returned numeric;v_waste numeric;v_wh uuid;v_movement_id uuid;v_factor numeric;v_source_unit text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id) or not private.has_permission('inventory.move',v_order.branch_id) then
  raise exception 'You do not have permission to record production material usage' using errcode='42501'; end if;
 if v_order.status not in ('in_progress','ready_to_receive') or exists(select 1 from public.production_receipts where production_order_id=p_order_id) then
  raise exception 'Material usage is locked after production output is received' using errcode='22023'; end if;
 for v_line in select value from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
  select * into v_mat from public.production_order_materials where id=(v_line->>'material_id')::uuid and production_order_id=p_order_id for update;
  if not found then raise exception 'Production material line not found' using errcode='P0002'; end if;
  v_factor:=coalesce(v_mat.conversion_to_base,1);v_source_unit:=coalesce(v_mat.source_unit_code,v_mat.unit_code);
  if v_factor<=0 then raise exception 'Production material conversion must be positive' using errcode='23514'; end if;
  v_consumed:=coalesce((v_line->>'consumed_quantity')::numeric,0);
  v_returned:=coalesce((v_line->>'returned_quantity')::numeric,0);
  v_waste:=coalesce((v_line->>'waste_quantity')::numeric,0);
  if v_consumed<0 or v_returned<0 or v_waste<0 or v_consumed+v_returned+v_waste<=0
   or v_consumed+v_returned+v_waste>v_mat.issued_quantity-v_mat.consumed_quantity-v_mat.returned_quantity-v_mat.waste_quantity then
   raise exception 'Material usage quantities exceed the issued balance' using errcode='23514'; end if;
  if v_returned>0 then
   v_wh:=nullif(v_line->>'warehouse_id','')::uuid;
   if v_wh is null or not exists(select 1 from public.warehouses where id=v_wh and branch_id=v_order.branch_id and is_active) then
    raise exception 'A valid return warehouse is required' using errcode='22023'; end if;
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,production_order_id,production_order_material_id)
   values(v_order.organization_id,v_order.branch_id,v_wh,v_mat.material_product_id,v_mat.variant_id,now(),'production_return',
    v_returned,0,v_mat.unit_cost,auth.uid(),v_returned/v_factor,v_source_unit,v_factor,p_order_id,v_mat.id) returning id into v_movement_id;
   insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,
    quantity,unit_code,entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
   values(p_order_id,v_mat.id,'returned',v_mat.material_product_id,v_mat.variant_id,v_returned,v_mat.unit_code,v_returned/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,v_wh,v_movement_id,current_date,auth.uid());
  end if;
  if v_consumed>0 then
   insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,
    quantity,unit_code,entered_quantity,source_unit_code,conversion_to_base,unit_cost,transaction_date,created_by)
   values(p_order_id,v_mat.id,'consumed',v_mat.material_product_id,v_mat.variant_id,v_consumed,v_mat.unit_code,v_consumed/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,current_date,auth.uid());
  end if;
  if v_waste>0 then
   insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,
    quantity,unit_code,entered_quantity,source_unit_code,conversion_to_base,unit_cost,transaction_date,created_by)
   values(p_order_id,v_mat.id,'waste',v_mat.material_product_id,v_mat.variant_id,v_waste,v_mat.unit_code,v_waste/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,current_date,auth.uid());
  end if;
  update public.production_order_materials set consumed_quantity=consumed_quantity+v_consumed,
   returned_quantity=returned_quantity+v_returned,waste_quantity=waste_quantity+v_waste where id=v_mat.id;
 end loop;
 if not exists(select 1 from public.production_order_materials where production_order_id=p_order_id
  and issued_quantity<>consumed_quantity+returned_quantity+waste_quantity) then
  update public.production_orders set status='ready_to_receive' where id=p_order_id;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),'production_materials.reconciled','production_orders',p_order_id,jsonb_build_object('status','updated'));
end $$;

create or replace function private.dispatch_subcontract_materials_impl(p_job_id uuid,p_warehouse_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_job public.subcontract_jobs%rowtype;v_mat public.subcontract_job_materials%rowtype;v_qty numeric;v_available numeric;v_cost numeric;
 v_movement_id uuid;v_key text;v_factor numeric;v_source_unit text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_job from public.subcontract_jobs where id=p_job_id for update;
 if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
 if not private.has_permission('subcontracting.manage',v_job.branch_id) or not private.has_permission('inventory.move',v_job.branch_id) then
  raise exception 'You do not have permission to dispatch subcontract materials' using errcode='42501'; end if;
 if v_job.status not in ('draft','in_progress') then raise exception 'Subcontract job is not open for dispatch' using errcode='22023'; end if;
 if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_job.branch_id and is_active) then
  raise exception 'Dispatch warehouse is invalid' using errcode='22023'; end if;
 for v_mat in select * from public.subcontract_job_materials where subcontract_job_id=p_job_id and sent_quantity<planned_quantity for update loop
  v_qty:=v_mat.planned_quantity-v_mat.sent_quantity;v_factor:=coalesce(v_mat.conversion_to_base,1);v_source_unit:=coalesce(v_mat.source_unit_code,v_mat.unit_code);
  if v_factor<=0 then raise exception 'Subcontract material conversion must be positive' using errcode='23514'; end if;
  v_key:=p_warehouse_id::text||':'||v_mat.material_product_id::text||':'||coalesce(v_mat.variant_id::text,'');
  perform pg_advisory_xact_lock(hashtextextended(v_key,0));
  select coalesce(sum(quantity_in-quantity_out),0) into v_available from public.stock_movements
   where warehouse_id=p_warehouse_id and product_id=v_mat.material_product_id and variant_id is not distinct from v_mat.variant_id;
  if v_available<v_qty then raise exception 'Insufficient subcontract material stock: available %, required %',v_available,v_qty using errcode='23514'; end if;
  select case when coalesce(sum(quantity_in-quantity_out),0)>0 then greatest(0,
   sum((quantity_in-quantity_out)*unit_cost)/sum(quantity_in-quantity_out)) else 0 end into v_cost
   from public.stock_movements where warehouse_id=p_warehouse_id and product_id=v_mat.material_product_id and variant_id is not distinct from v_mat.variant_id;
  insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
   quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,subcontract_job_id,subcontract_job_material_id)
  values(v_job.organization_id,v_job.branch_id,p_warehouse_id,v_mat.material_product_id,v_mat.variant_id,now(),'subcontract_sent',
   0,v_qty,v_cost,auth.uid(),v_qty/v_factor,v_source_unit,v_factor,p_job_id,v_mat.id) returning id into v_movement_id;
  insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
   entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
  values(p_job_id,'sent',v_mat.material_product_id,v_mat.variant_id,v_qty,v_mat.unit_code,v_qty/v_factor,v_source_unit,v_factor,
   v_cost,p_warehouse_id,v_movement_id,current_date,auth.uid());
  update public.subcontract_job_materials set sent_quantity=sent_quantity+v_qty,unit_cost=v_cost where id=v_mat.id;
 end loop;
 update public.subcontract_jobs set status='in_progress',sent_at=coalesce(sent_at,now()) where id=p_job_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract_materials.dispatched','subcontract_jobs',p_job_id,
 jsonb_build_object('warehouse_id',p_warehouse_id));
end $$;

create or replace function private.record_subcontract_material_usage_impl(p_job_id uuid,p_lines jsonb)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_job public.subcontract_jobs%rowtype;v_line jsonb;v_mat public.subcontract_job_materials%rowtype;
 v_consumed numeric;v_returned numeric;v_waste numeric;v_wh uuid;v_movement_id uuid;v_factor numeric;v_source_unit text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_job from public.subcontract_jobs where id=p_job_id for update;
 if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
 if not private.has_permission('subcontracting.manage',v_job.branch_id) or not private.has_permission('inventory.move',v_job.branch_id) then
  raise exception 'You do not have permission to record subcontract material usage' using errcode='42501'; end if;
 if v_job.status not in ('in_progress','ready_to_receive') or exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=p_job_id) then
  raise exception 'Material usage is locked after subcontract output receipt' using errcode='22023'; end if;
 for v_line in select value from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
  select * into v_mat from public.subcontract_job_materials where id=(v_line->>'material_id')::uuid and subcontract_job_id=p_job_id for update;
  if not found then raise exception 'Subcontract material line not found' using errcode='P0002'; end if;
  v_factor:=coalesce(v_mat.conversion_to_base,1);v_source_unit:=coalesce(v_mat.source_unit_code,v_mat.unit_code);
  if v_factor<=0 then raise exception 'Subcontract material conversion must be positive' using errcode='23514'; end if;
  v_consumed:=coalesce((v_line->>'consumed_quantity')::numeric,0);v_returned:=coalesce((v_line->>'returned_quantity')::numeric,0);v_waste:=coalesce((v_line->>'waste_quantity')::numeric,0);
  if v_consumed<0 or v_returned<0 or v_waste<0 or v_consumed+v_returned+v_waste<=0
   or v_consumed+v_returned+v_waste>v_mat.sent_quantity-v_mat.consumed_quantity-v_mat.returned_quantity-v_mat.waste_quantity then
   raise exception 'Subcontract material usage exceeds dispatched quantity' using errcode='23514'; end if;
  if v_returned>0 then
   v_wh:=nullif(v_line->>'warehouse_id','')::uuid;
   if v_wh is null or not exists(select 1 from public.warehouses where id=v_wh and branch_id=v_job.branch_id and is_active) then
    raise exception 'A valid return warehouse is required' using errcode='22023'; end if;
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,subcontract_job_id,subcontract_job_material_id)
   values(v_job.organization_id,v_job.branch_id,v_wh,v_mat.material_product_id,v_mat.variant_id,now(),'subcontract_return',
    v_returned,0,v_mat.unit_cost,auth.uid(),v_returned/v_factor,v_source_unit,v_factor,p_job_id,v_mat.id) returning id into v_movement_id;
   insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
    entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
   values(p_job_id,'returned',v_mat.material_product_id,v_mat.variant_id,v_returned,v_mat.unit_code,v_returned/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,v_wh,v_movement_id,current_date,auth.uid());
  end if;
  if v_consumed>0 then
   insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
    entered_quantity,source_unit_code,conversion_to_base,unit_cost,transaction_date,created_by)
   values(p_job_id,'consumed',v_mat.material_product_id,v_mat.variant_id,v_consumed,v_mat.unit_code,v_consumed/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,current_date,auth.uid());
  end if;
  if v_waste>0 then
   insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
    entered_quantity,source_unit_code,conversion_to_base,unit_cost,transaction_date,created_by)
   values(p_job_id,'waste',v_mat.material_product_id,v_mat.variant_id,v_waste,v_mat.unit_code,v_waste/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,current_date,auth.uid());
  end if;
  update public.subcontract_job_materials set consumed_quantity=consumed_quantity+v_consumed,
   returned_quantity=returned_quantity+v_returned,waste_quantity=waste_quantity+v_waste where id=v_mat.id;
 end loop;
 if not exists(select 1 from public.subcontract_job_materials where subcontract_job_id=p_job_id
  and sent_quantity<>consumed_quantity+returned_quantity+waste_quantity) then
  update public.subcontract_jobs set status='ready_to_receive' where id=p_job_id;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract_materials.reconciled','subcontract_jobs',p_job_id,jsonb_build_object('status','updated'));
end $$;
