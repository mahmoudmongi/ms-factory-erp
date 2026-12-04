alter table public.production_receipts add column if not exists unit_cost numeric not null default 0 check(unit_cost>=0);
alter table public.production_receipts add column if not exists stock_movement_id uuid references public.stock_movements(id);
alter table public.stock_movements add column if not exists production_order_id uuid references public.production_orders(id);
alter table public.stock_movements add column if not exists production_order_material_id uuid references public.production_order_materials(id);
create table public.production_material_transactions(
 id uuid primary key default gen_random_uuid(),production_order_id uuid not null references public.production_orders(id) on delete cascade,
 production_order_material_id uuid not null references public.production_order_materials(id),
 movement_type text not null check(movement_type in ('issued','consumed','returned','waste')),
 product_id uuid not null references public.products(id),variant_id uuid references public.product_variants(id),
 quantity numeric not null check(quantity>0),unit_code text not null references public.units_of_measure(code),
 unit_cost numeric not null default 0 check(unit_cost>=0),warehouse_id uuid references public.warehouses(id),
 stock_movement_id uuid references public.stock_movements(id),transaction_date date not null default current_date,
 notes text,created_by uuid references public.profiles(id),created_at timestamptz not null default now(),
 check((movement_type in ('issued','returned') and warehouse_id is not null and stock_movement_id is not null)
    or (movement_type in ('consumed','waste') and stock_movement_id is null))
);
create index production_material_tx_order_idx on public.production_material_transactions(production_order_id,transaction_date);
alter table public.production_material_transactions enable row level security;
create policy production_material_transactions_select on public.production_material_transactions for select to authenticated
using(exists(select 1 from public.production_orders o where o.id=production_order_id
 and private.has_any_permission(array['production.manage','accounting.view'],o.branch_id)));
revoke all privileges on table public.production_material_transactions from public,anon,authenticated;
grant select on table public.production_material_transactions to authenticated;
revoke insert,update,delete on public.boms,public.bom_lines,public.production_orders,public.production_order_materials,
 public.production_operations,public.production_cost_entries,public.production_receipts from public,anon,authenticated;
grant select on public.boms,public.bom_lines,public.production_orders,public.production_order_materials,
 public.production_operations,public.production_cost_entries,public.production_receipts to authenticated;
CREATE OR REPLACE FUNCTION private.create_bom_impl(p_product_id uuid, p_output_quantity numeric, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_product public.products%rowtype; v_bom_id uuid; v_line jsonb; v_material public.products%rowtype; v_version integer;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_product from public.products where id=p_product_id and is_active;
 if not found then raise exception 'Finished product not found or inactive' using errcode='P0002'; end if;
 if not private.has_org_permission(array['production.manage'],v_product.organization_id) then raise exception 'You do not have permission to manage this bill of materials' using errcode='42501'; end if;
 if v_product.product_kind<>'finished_good' then raise exception 'BOM output must be a finished good' using errcode='22023'; end if;
 if p_output_quantity<=0 or jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then
  raise exception 'BOM output quantity and material lines are required' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_product_id::text||':bom',0));
 select coalesce(max(version),0)+1 into v_version from public.boms where product_id=p_product_id;
 update public.boms set is_active=false where product_id=p_product_id and is_active;
 insert into public.boms(product_id,version,output_quantity,is_active) values(p_product_id,v_version,p_output_quantity,true) returning id into v_bom_id;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  select * into v_material from public.products where id=(v_line->>'material_product_id')::uuid and organization_id=v_product.organization_id and is_active;
  if not found then raise exception 'BOM material is invalid or belongs to another organization' using errcode='22023'; end if;
  if v_material.id=p_product_id then raise exception 'A product cannot consume itself in its BOM' using errcode='22023'; end if;
  if coalesce((v_line->>'quantity')::numeric,0)<=0 then raise exception 'BOM material quantity must be positive' using errcode='22023'; end if;
  insert into public.bom_lines(bom_id,material_product_id,quantity,expected_waste_percent)
  values(v_bom_id,v_material.id,(v_line->>'quantity')::numeric,coalesce((v_line->>'expected_waste_percent')::numeric,0));
 end loop;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_product.organization_id,auth.uid(),'bom.created','boms',v_bom_id,jsonb_build_object('product_id',p_product_id,'version',v_version));
 return v_bom_id;
end $function$


CREATE OR REPLACE FUNCTION public.create_bom(p_product_id uuid, p_output_quantity numeric, p_lines jsonb)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.create_bom_impl(p_product_id,p_output_quantity,p_lines); $function$


CREATE OR REPLACE FUNCTION private.create_production_order_impl(p_organization_id uuid, p_branch_id uuid, p_order_number text, p_product_id uuid, p_bom_id uuid, p_planned_quantity numeric, p_planned_start date, p_planned_end date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_product public.products%rowtype; v_bom public.boms%rowtype; v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('production.manage',p_branch_id) then raise exception 'You do not have permission to create production orders' using errcode='42501'; end if;
 if not exists(select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
 select * into v_product from public.products where id=p_product_id and organization_id=p_organization_id and is_active and product_kind='finished_good';
 if not found then raise exception 'Production output product is invalid' using errcode='22023'; end if;
 select * into v_bom from public.boms where id=p_bom_id and product_id=p_product_id and is_active;
 if not found then raise exception 'An active BOM for this finished product is required' using errcode='22023'; end if;
 if p_planned_quantity<=0 or nullif(trim(p_order_number),'') is null or (p_planned_start is not null and p_planned_end is not null and p_planned_start>p_planned_end) then
  raise exception 'Production order details are invalid' using errcode='22023'; end if;
 insert into public.production_orders(organization_id,branch_id,order_number,product_id,bom_id,planned_quantity,status,planned_start,planned_end)
 values(p_organization_id,p_branch_id,upper(trim(p_order_number)),p_product_id,p_bom_id,p_planned_quantity,'draft',p_planned_start,p_planned_end)
 returning id into v_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,p_branch_id,auth.uid(),'production_order.created','production_orders',v_id,jsonb_build_object('status','draft','planned_quantity',p_planned_quantity));
 return v_id;
end $function$


CREATE OR REPLACE FUNCTION public.create_production_order(p_organization_id uuid, p_branch_id uuid, p_order_number text, p_product_id uuid, p_bom_id uuid, p_planned_quantity numeric, p_planned_start date DEFAULT NULL::date, p_planned_end date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
 select private.create_production_order_impl(p_organization_id,p_branch_id,p_order_number,p_product_id,p_bom_id,p_planned_quantity,p_planned_start,p_planned_end);
$function$


CREATE OR REPLACE FUNCTION private.release_production_order_impl(p_order_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_order public.production_orders%rowtype; v_bom public.boms%rowtype; v_line record; v_unit text; v_required numeric;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id) then raise exception 'You do not have permission to release production orders' using errcode='42501'; end if;
 if v_order.status<>'draft' then raise exception 'Only draft production orders can be released' using errcode='22023'; end if;
 select * into v_bom from public.boms where id=v_order.bom_id and product_id=v_order.product_id and is_active;
 if not found then raise exception 'Active BOM is missing' using errcode='23514'; end if;
 for v_line in select * from public.bom_lines where bom_id=v_bom.id loop
  select base_unit into v_unit from public.products where id=v_line.material_product_id and organization_id=v_order.organization_id and is_active;
  if not found then raise exception 'A BOM material is inactive or outside the organization' using errcode='23514'; end if;
  v_required:=round((v_order.planned_quantity/v_bom.output_quantity)*v_line.quantity*(1+v_line.expected_waste_percent/100),6);
  insert into public.production_order_materials(production_order_id,material_product_id,unit_code,planned_quantity)
  values(p_order_id,v_line.material_product_id,v_unit,v_required);
 end loop;
 update public.production_orders set status='released' where id=p_order_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),'production_order.released','production_orders',p_order_id,
 jsonb_build_object('status','draft'),jsonb_build_object('status','released'));
end $function$


CREATE OR REPLACE FUNCTION public.release_production_order(p_order_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.release_production_order_impl(p_order_id); $function$


CREATE OR REPLACE FUNCTION private.issue_production_materials_impl(p_order_id uuid, p_warehouse_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_order public.production_orders%rowtype; v_mat public.production_order_materials%rowtype; v_qty numeric; v_available numeric; v_cost numeric; v_movement_id uuid; v_key text;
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
  v_qty:=v_mat.planned_quantity-v_mat.issued_quantity;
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
   0,v_qty,v_cost,auth.uid(),v_qty,v_mat.unit_code,1,p_order_id,v_mat.id) returning id into v_movement_id;
  insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,
   quantity,unit_code,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
  values(p_order_id,v_mat.id,'issued',v_mat.material_product_id,v_mat.variant_id,v_qty,v_mat.unit_code,v_cost,p_warehouse_id,v_movement_id,current_date,auth.uid());
  update public.production_order_materials set issued_quantity=issued_quantity+v_qty,unit_cost=v_cost where id=v_mat.id;
 end loop;
 update public.production_orders set status='in_progress' where id=p_order_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),'production_materials.issued','production_orders',p_order_id,
 jsonb_build_object('warehouse_id',p_warehouse_id));
end $function$


CREATE OR REPLACE FUNCTION public.issue_production_materials(p_order_id uuid, p_warehouse_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.issue_production_materials_impl(p_order_id,p_warehouse_id); $function$


CREATE OR REPLACE FUNCTION private.record_production_material_usage_impl(p_order_id uuid, p_lines jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_order public.production_orders%rowtype; v_line jsonb; v_mat public.production_order_materials%rowtype;
 v_consumed numeric; v_returned numeric; v_waste numeric; v_available numeric; v_wh uuid; v_movement_id uuid;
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
    v_returned,0,v_mat.unit_cost,auth.uid(),v_returned,v_mat.unit_code,1,p_order_id,v_mat.id) returning id into v_movement_id;
   insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,
    quantity,unit_code,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
   values(p_order_id,v_mat.id,'returned',v_mat.material_product_id,v_mat.variant_id,v_returned,v_mat.unit_code,v_mat.unit_cost,v_wh,v_movement_id,current_date,auth.uid());
  end if;
  if v_consumed>0 then
   insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,quantity,unit_code,unit_cost,transaction_date,created_by)
   values(p_order_id,v_mat.id,'consumed',v_mat.material_product_id,v_mat.variant_id,v_consumed,v_mat.unit_code,v_mat.unit_cost,current_date,auth.uid());
  end if;
  if v_waste>0 then
   insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,quantity,unit_code,unit_cost,transaction_date,created_by)
   values(p_order_id,v_mat.id,'waste',v_mat.material_product_id,v_mat.variant_id,v_waste,v_mat.unit_code,v_mat.unit_cost,current_date,auth.uid());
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
end $function$


CREATE OR REPLACE FUNCTION public.record_production_material_usage(p_order_id uuid, p_lines jsonb)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.record_production_material_usage_impl(p_order_id,p_lines); $function$


CREATE OR REPLACE FUNCTION private.add_production_cost_impl(p_order_id uuid, p_cost_type text, p_description text, p_amount numeric, p_currency_code text, p_exchange_rate numeric, p_cost_date date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_order public.production_orders%rowtype; v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id) then raise exception 'You do not have permission to add production costs' using errcode='42501'; end if;
 if v_order.status not in ('in_progress','ready_to_receive') or exists(select 1 from public.production_receipts where production_order_id=p_order_id) then
  raise exception 'Production costs are locked after output receipt' using errcode='22023'; end if;
 if p_amount<=0 or p_exchange_rate<=0 or nullif(trim(p_cost_type),'') is null or nullif(trim(p_description),'') is null then
  raise exception 'Production cost details are invalid' using errcode='22023'; end if;
 insert into public.production_cost_entries(production_order_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by)
 values(p_order_id,p_cost_type,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date,auth.uid()) returning id into v_id;
 return v_id;
end $function$


CREATE OR REPLACE FUNCTION public.add_production_cost(p_order_id uuid, p_cost_type text, p_description text, p_amount numeric, p_currency_code text, p_exchange_rate numeric, p_cost_date date)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.add_production_cost_impl(p_order_id,p_cost_type,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date); $function$


CREATE OR REPLACE FUNCTION private.receive_production_output_impl(p_order_id uuid, p_warehouse_id uuid, p_received_quantity numeric, p_accepted_quantity numeric, p_rejected_quantity numeric, p_receipt_date date, p_notes text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_order public.production_orders%rowtype; v_total_cost numeric; v_unit_cost numeric; v_receipt_id uuid; v_movement_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id) or not private.has_permission('inventory.move',v_order.branch_id) then
  raise exception 'You do not have permission to receive production output' using errcode='42501'; end if;
 if v_order.status<>'ready_to_receive' then raise exception 'All issued materials must be reconciled before output receipt' using errcode='22023'; end if;
 if exists(select 1 from public.production_receipts where production_order_id=p_order_id) then raise exception 'Production output has already been received' using errcode='22023'; end if;
 if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_order.branch_id and is_active) then
  raise exception 'Finished goods warehouse is invalid' using errcode='22023'; end if;
 if p_received_quantity<>v_order.planned_quantity or p_received_quantity<=0 or p_accepted_quantity<=0 or p_rejected_quantity<0
  or p_accepted_quantity+p_rejected_quantity<>p_received_quantity then
  raise exception 'Final receipt must reconcile the full planned quantity into accepted and rejected quantities' using errcode='23514'; end if;
 select coalesce(sum((consumed_quantity+waste_quantity)*unit_cost),0) into v_total_cost
 from public.production_order_materials where production_order_id=p_order_id;
 select v_total_cost+coalesce(sum(amount*exchange_rate),0) into v_total_cost from public.production_cost_entries where production_order_id=p_order_id;
 v_unit_cost:=case when p_accepted_quantity>0 then round(v_total_cost/p_accepted_quantity,6) else 0 end;
 insert into public.production_receipts(production_order_id,product_id,warehouse_id,receipt_date,received_quantity,accepted_quantity,rejected_quantity,created_by,notes,unit_cost)
 values(p_order_id,v_order.product_id,p_warehouse_id,p_receipt_date,p_received_quantity,p_accepted_quantity,p_rejected_quantity,auth.uid(),p_notes,v_unit_cost)
 returning id into v_receipt_id;
 insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,
  created_by,entered_quantity,unit_code,conversion_to_base,production_order_id)
 select v_order.organization_id,v_order.branch_id,p_warehouse_id,v_order.product_id,p_receipt_date::timestamptz,'production_receipt',
  p_accepted_quantity,0,v_unit_cost,auth.uid(),p_accepted_quantity,p.base_unit,1,p_order_id
 from public.products p where p.id=v_order.product_id
 returning id into v_movement_id;
 update public.production_receipts set stock_movement_id=v_movement_id where id=v_receipt_id;
 update public.production_orders set produced_quantity=p_accepted_quantity,status='completed' where id=p_order_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),'production_order.completed','production_orders',p_order_id,
 jsonb_build_object('status','ready_to_receive'),jsonb_build_object('status','completed','accepted_quantity',p_accepted_quantity,'unit_cost',v_unit_cost));
 return v_receipt_id;
end $function$


CREATE OR REPLACE FUNCTION public.receive_production_output(p_order_id uuid, p_warehouse_id uuid, p_received_quantity numeric, p_accepted_quantity numeric, p_rejected_quantity numeric, p_receipt_date date, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
 select private.receive_production_output_impl(p_order_id,p_warehouse_id,p_received_quantity,p_accepted_quantity,p_rejected_quantity,p_receipt_date,p_notes);
$function$

revoke all on function private.create_bom_impl(uuid,numeric,jsonb) from public,anon;
grant execute on function private.create_bom_impl(uuid,numeric,jsonb) to authenticated;
revoke all on function private.create_production_order_impl(uuid,uuid,text,uuid,uuid,numeric,date,date) from public,anon;
grant execute on function private.create_production_order_impl(uuid,uuid,text,uuid,uuid,numeric,date,date) to authenticated;
revoke all on function private.release_production_order_impl(uuid) from public,anon;
grant execute on function private.release_production_order_impl(uuid) to authenticated;
revoke all on function private.issue_production_materials_impl(uuid,uuid) from public,anon;
grant execute on function private.issue_production_materials_impl(uuid,uuid) to authenticated;
revoke all on function private.record_production_material_usage_impl(uuid,jsonb) from public,anon;
grant execute on function private.record_production_material_usage_impl(uuid,jsonb) to authenticated;
revoke all on function private.add_production_cost_impl(uuid,text,text,numeric,text,numeric,date) from public,anon;
grant execute on function private.add_production_cost_impl(uuid,text,text,numeric,text,numeric,date) to authenticated;
revoke all on function private.receive_production_output_impl(uuid,uuid,numeric,numeric,numeric,date,text) from public,anon;
grant execute on function private.receive_production_output_impl(uuid,uuid,numeric,numeric,numeric,date,text) to authenticated;
revoke all on function public.create_bom(uuid,numeric,jsonb) from public,anon;
grant execute on function public.create_bom(uuid,numeric,jsonb) to authenticated;
revoke all on function public.create_production_order(uuid,uuid,text,uuid,uuid,numeric,date,date) from public,anon;
grant execute on function public.create_production_order(uuid,uuid,text,uuid,uuid,numeric,date,date) to authenticated;
revoke all on function public.release_production_order(uuid) from public,anon;
grant execute on function public.release_production_order(uuid) to authenticated;
revoke all on function public.issue_production_materials(uuid,uuid) from public,anon;
grant execute on function public.issue_production_materials(uuid,uuid) to authenticated;
revoke all on function public.record_production_material_usage(uuid,jsonb) from public,anon;
grant execute on function public.record_production_material_usage(uuid,jsonb) to authenticated;
revoke all on function public.add_production_cost(uuid,text,text,numeric,text,numeric,date) from public,anon;
grant execute on function public.add_production_cost(uuid,text,text,numeric,text,numeric,date) to authenticated;
revoke all on function public.receive_production_output(uuid,uuid,numeric,numeric,numeric,date,text) from public,anon;
grant execute on function public.receive_production_output(uuid,uuid,numeric,numeric,numeric,date,text) to authenticated;
