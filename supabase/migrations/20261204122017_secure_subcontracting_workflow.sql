alter table public.subcontract_job_receipts add column if not exists stock_movement_id uuid references public.stock_movements(id);
alter table public.stock_movements add column if not exists subcontract_job_id uuid references public.subcontract_jobs(id);
alter table public.stock_movements add column if not exists subcontract_job_material_id uuid;
create table public.subcontract_job_materials(
 id uuid primary key default gen_random_uuid(),subcontract_job_id uuid not null references public.subcontract_jobs(id) on delete cascade,
 material_product_id uuid not null references public.products(id),variant_id uuid references public.product_variants(id),
 unit_code text not null references public.units_of_measure(code),planned_quantity numeric not null check(planned_quantity>0),
 sent_quantity numeric not null default 0 check(sent_quantity>=0),consumed_quantity numeric not null default 0 check(consumed_quantity>=0),
 returned_quantity numeric not null default 0 check(returned_quantity>=0),waste_quantity numeric not null default 0 check(waste_quantity>=0),
 unit_cost numeric not null default 0 check(unit_cost>=0),check(consumed_quantity+returned_quantity+waste_quantity<=sent_quantity)
);
alter table public.stock_movements add constraint stock_movements_subcontract_job_material_id_fkey
 foreign key(subcontract_job_material_id) references public.subcontract_job_materials(id);
create index subcontract_job_materials_job_idx on public.subcontract_job_materials(subcontract_job_id);
alter table public.subcontract_job_materials enable row level security;
create policy subcontract_job_materials_select on public.subcontract_job_materials for select to authenticated
using(exists(select 1 from public.subcontract_jobs j where j.id=subcontract_job_id
 and private.has_any_permission(array['subcontracting.manage','accounting.view'],j.branch_id)));
revoke all privileges on table public.subcontract_job_materials from public,anon,authenticated;
grant select on table public.subcontract_job_materials to authenticated;
revoke insert,update,delete on public.subcontract_jobs,public.subcontract_job_material_transactions,
 public.subcontract_job_receipts,public.subcontract_job_costs from public,anon,authenticated;
grant select on public.subcontract_jobs,public.subcontract_job_material_transactions,
 public.subcontract_job_receipts,public.subcontract_job_costs to authenticated;
CREATE OR REPLACE FUNCTION private.create_subcontract_job_impl(p_organization_id uuid, p_branch_id uuid, p_job_number text, p_subcontractor_id uuid, p_product_id uuid, p_planned_quantity numeric, p_expected_return_date date, p_materials jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_party public.parties%rowtype;v_product public.products%rowtype;v_id uuid;v_line jsonb;v_material public.products%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('subcontracting.manage',p_branch_id) then raise exception 'You do not have permission to create subcontract jobs' using errcode='42501'; end if;
 if not exists(select 1 from public.branches where id=p_branch_id and organization_id=p_organization_id) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
 select * into v_party from public.parties where id=p_subcontractor_id and organization_id=p_organization_id and is_active
  and party_kind in ('subcontractor','supplier','both');
 if not found then raise exception 'Subcontractor is invalid or inactive' using errcode='22023'; end if;
 select * into v_product from public.products where id=p_product_id and organization_id=p_organization_id and is_active and product_kind='finished_good';
 if not found then raise exception 'Subcontracted output must be an active finished good' using errcode='22023'; end if;
 if p_planned_quantity<=0 or nullif(trim(p_job_number),'') is null or jsonb_typeof(coalesce(p_materials,'[]'::jsonb))<>'array'
  or jsonb_array_length(coalesce(p_materials,'[]'::jsonb))=0 then raise exception 'Subcontract job and material details are required' using errcode='22023'; end if;
 insert into public.subcontract_jobs(organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,status,expected_return_date)
 values(p_organization_id,p_branch_id,upper(trim(p_job_number)),p_subcontractor_id,p_product_id,p_planned_quantity,'draft',p_expected_return_date)
 returning id into v_id;
 for v_line in select value from jsonb_array_elements(p_materials) loop
  select * into v_material from public.products where id=(v_line->>'material_product_id')::uuid and organization_id=p_organization_id and is_active;
  if not found or v_material.id=p_product_id then raise exception 'Subcontract material is invalid' using errcode='22023'; end if;
  if coalesce((v_line->>'quantity')::numeric,0)<=0 then raise exception 'Planned material quantity must be positive' using errcode='22023'; end if;
  insert into public.subcontract_job_materials(subcontract_job_id,material_product_id,variant_id,unit_code,planned_quantity)
  values(v_id,v_material.id,nullif(v_line->>'variant_id','')::uuid,v_material.base_unit,(v_line->>'quantity')::numeric);
 end loop;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,p_branch_id,auth.uid(),'subcontract_job.created','subcontract_jobs',v_id,
 jsonb_build_object('status','draft','planned_quantity',p_planned_quantity));
 return v_id;
end $function$


CREATE OR REPLACE FUNCTION public.create_subcontract_job(p_organization_id uuid, p_branch_id uuid, p_job_number text, p_subcontractor_id uuid, p_product_id uuid, p_planned_quantity numeric, p_expected_return_date date, p_materials jsonb)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
 select private.create_subcontract_job_impl(p_organization_id,p_branch_id,p_job_number,p_subcontractor_id,p_product_id,p_planned_quantity,p_expected_return_date,p_materials);
$function$


CREATE OR REPLACE FUNCTION private.dispatch_subcontract_materials_impl(p_job_id uuid, p_warehouse_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_job public.subcontract_jobs%rowtype;v_mat public.subcontract_job_materials%rowtype;v_qty numeric;v_available numeric;v_cost numeric;v_movement_id uuid;v_key text;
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
  v_qty:=v_mat.planned_quantity-v_mat.sent_quantity;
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
   0,v_qty,v_cost,auth.uid(),v_qty,v_mat.unit_code,1,p_job_id,v_mat.id) returning id into v_movement_id;
  insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
   unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
  values(p_job_id,'sent',v_mat.material_product_id,v_mat.variant_id,v_qty,v_mat.unit_code,v_cost,p_warehouse_id,v_movement_id,current_date,auth.uid());
  update public.subcontract_job_materials set sent_quantity=sent_quantity+v_qty,unit_cost=v_cost where id=v_mat.id;
 end loop;
 update public.subcontract_jobs set status='in_progress',sent_at=coalesce(sent_at,now()) where id=p_job_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract_materials.dispatched','subcontract_jobs',p_job_id,
 jsonb_build_object('warehouse_id',p_warehouse_id));
end $function$


CREATE OR REPLACE FUNCTION public.dispatch_subcontract_materials(p_job_id uuid, p_warehouse_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.dispatch_subcontract_materials_impl(p_job_id,p_warehouse_id); $function$


CREATE OR REPLACE FUNCTION private.record_subcontract_material_usage_impl(p_job_id uuid, p_lines jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_job public.subcontract_jobs%rowtype;v_line jsonb;v_mat public.subcontract_job_materials%rowtype;
 v_consumed numeric;v_returned numeric;v_waste numeric;v_wh uuid;v_movement_id uuid;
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
    v_returned,0,v_mat.unit_cost,auth.uid(),v_returned,v_mat.unit_code,1,p_job_id,v_mat.id) returning id into v_movement_id;
   insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
    unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
   values(p_job_id,'returned',v_mat.material_product_id,v_mat.variant_id,v_returned,v_mat.unit_code,v_mat.unit_cost,v_wh,v_movement_id,current_date,auth.uid());
  end if;
  if v_consumed>0 then
   insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,unit_cost,transaction_date,created_by)
   values(p_job_id,'consumed',v_mat.material_product_id,v_mat.variant_id,v_consumed,v_mat.unit_code,v_mat.unit_cost,current_date,auth.uid());
  end if;
  if v_waste>0 then
   insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,unit_cost,transaction_date,created_by)
   values(p_job_id,'waste',v_mat.material_product_id,v_mat.variant_id,v_waste,v_mat.unit_code,v_mat.unit_cost,current_date,auth.uid());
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
end $function$


CREATE OR REPLACE FUNCTION public.record_subcontract_material_usage(p_job_id uuid, p_lines jsonb)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.record_subcontract_material_usage_impl(p_job_id,p_lines); $function$


CREATE OR REPLACE FUNCTION private.add_subcontract_job_cost_impl(p_job_id uuid, p_cost_type text, p_description text, p_amount numeric, p_currency_code text, p_exchange_rate numeric, p_cost_date date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_job public.subcontract_jobs%rowtype;v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_job from public.subcontract_jobs where id=p_job_id for update;
 if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
 if not private.has_permission('subcontracting.manage',v_job.branch_id) then raise exception 'You do not have permission to add subcontract costs' using errcode='42501'; end if;
 if v_job.status not in ('in_progress','ready_to_receive') or exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=p_job_id) then
  raise exception 'Subcontract costs are locked after output receipt' using errcode='22023'; end if;
 if p_amount<=0 or p_exchange_rate<=0 or nullif(trim(p_cost_type),'') is null or nullif(trim(p_description),'') is null then
  raise exception 'Subcontract cost details are invalid' using errcode='22023'; end if;
 insert into public.subcontract_job_costs(subcontract_job_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by)
 values(p_job_id,p_cost_type,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date,auth.uid()) returning id into v_id;
 if p_cost_type='labor' then update public.subcontract_jobs set labor_cost=labor_cost+(p_amount*p_exchange_rate) where id=p_job_id; end if;
 return v_id;
end $function$


CREATE OR REPLACE FUNCTION public.add_subcontract_job_cost(p_job_id uuid, p_cost_type text, p_description text, p_amount numeric, p_currency_code text, p_exchange_rate numeric, p_cost_date date)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.add_subcontract_job_cost_impl(p_job_id,p_cost_type,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date); $function$


CREATE OR REPLACE FUNCTION private.receive_subcontract_output_impl(p_job_id uuid, p_warehouse_id uuid, p_received_quantity numeric, p_accepted_quantity numeric, p_rejected_quantity numeric, p_receipt_date date, p_notes text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_job public.subcontract_jobs%rowtype;v_total_cost numeric;v_unit_cost numeric;v_receipt_id uuid;v_movement_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_job from public.subcontract_jobs where id=p_job_id for update;
 if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
 if not private.has_permission('subcontracting.manage',v_job.branch_id) or not private.has_permission('inventory.move',v_job.branch_id) then
  raise exception 'You do not have permission to receive subcontract output' using errcode='42501'; end if;
 if v_job.status<>'ready_to_receive' then raise exception 'All dispatched materials must be reconciled before receipt' using errcode='22023'; end if;
 if exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=p_job_id) then raise exception 'Subcontract output has already been received' using errcode='22023'; end if;
 if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_job.branch_id and is_active) then raise exception 'Finished goods warehouse is invalid' using errcode='22023'; end if;
 if p_received_quantity<>v_job.planned_quantity or p_received_quantity<=0 or p_accepted_quantity<=0 or p_rejected_quantity<0
  or p_accepted_quantity+p_rejected_quantity<>p_received_quantity then
  raise exception 'Final receipt must reconcile the full planned quantity into accepted and rejected quantities' using errcode='23514'; end if;
 select coalesce(sum((consumed_quantity+waste_quantity)*unit_cost),0) into v_total_cost
 from public.subcontract_job_materials where subcontract_job_id=p_job_id;
 select v_total_cost+coalesce(sum(amount*exchange_rate),0) into v_total_cost from public.subcontract_job_costs where subcontract_job_id=p_job_id;
 v_unit_cost:=round(v_total_cost/p_accepted_quantity,6);
 insert into public.subcontract_job_receipts(subcontract_job_id,product_id,warehouse_id,receipt_date,received_quantity,accepted_quantity,rejected_quantity,unit_cost,notes,received_by)
 values(p_job_id,v_job.product_id,p_warehouse_id,p_receipt_date,p_received_quantity,p_accepted_quantity,p_rejected_quantity,v_unit_cost,p_notes,auth.uid())
 returning id into v_receipt_id;
 insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,
  created_by,entered_quantity,unit_code,conversion_to_base,subcontract_job_id)
 select v_job.organization_id,v_job.branch_id,p_warehouse_id,v_job.product_id,p_receipt_date::timestamptz,'subcontract_receipt',
  p_accepted_quantity,0,v_unit_cost,auth.uid(),p_accepted_quantity,p.base_unit,1,p_job_id
 from public.products p where p.id=v_job.product_id returning id into v_movement_id;
 update public.subcontract_job_receipts set stock_movement_id=v_movement_id where id=v_receipt_id;
 update public.subcontract_jobs set received_quantity=p_accepted_quantity,status='completed' where id=p_job_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract_job.completed','subcontract_jobs',p_job_id,
 jsonb_build_object('status','ready_to_receive'),jsonb_build_object('status','completed','accepted_quantity',p_accepted_quantity,'unit_cost',v_unit_cost));
 return v_receipt_id;
end $function$


CREATE OR REPLACE FUNCTION public.receive_subcontract_output(p_job_id uuid, p_warehouse_id uuid, p_received_quantity numeric, p_accepted_quantity numeric, p_rejected_quantity numeric, p_receipt_date date, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.receive_subcontract_output_impl(p_job_id,p_warehouse_id,p_received_quantity,p_accepted_quantity,p_rejected_quantity,p_receipt_date,p_notes); $function$

revoke all on function private.create_subcontract_job_impl(uuid,uuid,text,uuid,uuid,numeric,date,jsonb) from public,anon;
grant execute on function private.create_subcontract_job_impl(uuid,uuid,text,uuid,uuid,numeric,date,jsonb) to authenticated;
revoke all on function private.dispatch_subcontract_materials_impl(uuid,uuid) from public,anon;
grant execute on function private.dispatch_subcontract_materials_impl(uuid,uuid) to authenticated;
revoke all on function private.record_subcontract_material_usage_impl(uuid,jsonb) from public,anon;
grant execute on function private.record_subcontract_material_usage_impl(uuid,jsonb) to authenticated;
revoke all on function private.add_subcontract_job_cost_impl(uuid,text,text,numeric,text,numeric,date) from public,anon;
grant execute on function private.add_subcontract_job_cost_impl(uuid,text,text,numeric,text,numeric,date) to authenticated;
revoke all on function private.receive_subcontract_output_impl(uuid,uuid,numeric,numeric,numeric,date,text) from public,anon;
grant execute on function private.receive_subcontract_output_impl(uuid,uuid,numeric,numeric,numeric,date,text) to authenticated;
revoke all on function public.create_subcontract_job(uuid,uuid,text,uuid,uuid,numeric,date,jsonb) from public,anon;
grant execute on function public.create_subcontract_job(uuid,uuid,text,uuid,uuid,numeric,date,jsonb) to authenticated;
revoke all on function public.dispatch_subcontract_materials(uuid,uuid) from public,anon;
grant execute on function public.dispatch_subcontract_materials(uuid,uuid) to authenticated;
revoke all on function public.record_subcontract_material_usage(uuid,jsonb) from public,anon;
grant execute on function public.record_subcontract_material_usage(uuid,jsonb) to authenticated;
revoke all on function public.add_subcontract_job_cost(uuid,text,text,numeric,text,numeric,date) from public,anon;
grant execute on function public.add_subcontract_job_cost(uuid,text,text,numeric,text,numeric,date) to authenticated;
revoke all on function public.receive_subcontract_output(uuid,uuid,numeric,numeric,numeric,date,text) from public,anon;
grant execute on function public.receive_subcontract_output(uuid,uuid,numeric,numeric,numeric,date,text) to authenticated;
