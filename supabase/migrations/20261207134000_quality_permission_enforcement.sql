-- Switch quality actions to independent permissions while preserving branch scope.
CREATE OR REPLACE FUNCTION private.add_quality_rework_cost_impl(p_rework_order_id uuid, p_reference text, p_description text, p_amount numeric, p_currency_code text, p_exchange_rate numeric, p_cost_date date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
 rw public.production_rework_orders%rowtype;
 v_id uuid;
 v_existing_amount numeric;
 v_existing_currency text;
 v_existing_rate numeric;
 v_existing_description text;
 v_cost_center uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if nullif(trim(p_reference),'') is null or length(p_reference)>100 or nullif(trim(p_description),'') is null
   or p_amount is null or p_amount<=0 or p_exchange_rate is null or p_exchange_rate<=0
   or p_currency_code is null or p_cost_date is null then
  raise exception 'Rework cost details are invalid' using errcode='22023';
 end if;
 select * into rw from public.production_rework_orders where id=p_rework_order_id for update;
 if not found then raise exception 'Rework order not found' using errcode='P0002'; end if;
 select cost_center_id into v_cost_center from public.production_rework_orders where id=rw.id;
 if not private.has_permission('quality.rework.manage',rw.branch_id) then
  raise exception 'Permission denied' using errcode='42501';
 end if;
 if rw.status not in ('open','in_progress') then raise exception 'Rework cost is locked after completion' using errcode='22023'; end if;
 if rw.source_type='production_order' then
  select id,amount,currency_code,exchange_rate,description into v_id,v_existing_amount,v_existing_currency,v_existing_rate,v_existing_description
   from public.production_cost_entries where production_rework_order_id=rw.id and rework_reference=trim(p_reference);
 else
  select id,amount,currency_code,exchange_rate,description into v_id,v_existing_amount,v_existing_currency,v_existing_rate,v_existing_description
   from public.subcontract_job_costs where production_rework_order_id=rw.id and rework_reference=trim(p_reference);
 end if;
 if v_id is not null then
  if v_existing_amount<>p_amount or v_existing_currency<>p_currency_code or v_existing_rate<>p_exchange_rate
    or v_existing_description<>'Rework / '||rw.rework_number||' / '||trim(p_description) then
   raise exception 'Rework cost reference was already used with different values' using errcode='23505';
  end if;
  return v_id;
 end if;
 if rw.source_type='production_order' then
  insert into public.production_cost_entries(production_order_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by,production_rework_order_id,rework_reference,cost_center_id)
  values(rw.source_id,'other','Rework / '||rw.rework_number||' / '||trim(p_description),p_amount,p_currency_code,p_exchange_rate,p_cost_date,auth.uid(),rw.id,trim(p_reference),v_cost_center)
  returning id into v_id;
 else
  insert into public.subcontract_job_costs(subcontract_job_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by,production_rework_order_id,rework_reference,cost_center_id)
  values(rw.source_id,'other','Rework / '||rw.rework_number||' / '||trim(p_description),p_amount,p_currency_code,p_exchange_rate,p_cost_date,auth.uid(),rw.id,trim(p_reference),v_cost_center)
  returning id into v_id;
 end if;
 update public.production_rework_orders set additional_cost_base=additional_cost_base+round(p_amount*p_exchange_rate,4) where id=rw.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(rw.organization_id,rw.branch_id,auth.uid(),'quality.rework.cost_recorded','production_rework_orders',rw.id,
  jsonb_build_object('cost_entry_id',v_id,'amount',p_amount,'currency_code',p_currency_code,'exchange_rate',p_exchange_rate,'base_amount',round(p_amount*p_exchange_rate,4)));
 return v_id;
end $function$


CREATE OR REPLACE FUNCTION private.cancel_quality_inspection_impl(p_inspection_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare i public.quality_inspections%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into i from public.quality_inspections where id=p_inspection_id for update;
 if not found then raise exception 'Quality inspection not found' using errcode='P0002'; end if;
 if not private.has_permission('quality.inspect',i.branch_id) then raise exception 'Permission denied' using errcode='42501'; end if;
 if i.status<>'draft' then raise exception 'Only draft inspections can be cancelled' using errcode='22023'; end if;
 update public.quality_inspections set status='cancelled',notes=concat_ws(E'\n',notes,'Cancelled: '||coalesce(nullif(trim(p_reason),''),'No reason supplied')) where id=p_inspection_id;
 if i.rework_order_id is not null then update public.production_rework_orders set reinspection_id=null where id=i.rework_order_id and reinspection_id=p_inspection_id; end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(i.organization_id,i.branch_id,auth.uid(),'quality.inspection.cancelled','quality_inspections',p_inspection_id,
 jsonb_build_object('status','draft'),jsonb_build_object('status','cancelled','reason',p_reason));
end $function$


CREATE OR REPLACE FUNCTION private.complete_quality_rework_impl(p_id uuid, p_notes text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare rw public.production_rework_orders%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into rw from public.production_rework_orders where id=p_id for update;
 if not found then raise exception 'Rework order not found' using errcode='P0002'; end if;
 if not private.has_permission('quality.rework.manage',rw.branch_id) then raise exception 'Permission denied' using errcode='42501'; end if;
 if rw.status not in ('open','in_progress') then raise exception 'Rework order is not open' using errcode='22023'; end if;
 if exists(
  select 1
  from (
   select product_id,variant_id,
    sum(quantity) filter(where movement_type='issued') as issued_quantity,
    sum(quantity) filter(where movement_type in ('returned','consumed','waste')) as accounted_quantity
   from public.quality_rework_material_transactions
   where rework_order_id=rw.id
   group by product_id,variant_id
  ) balances
  where coalesce(balances.issued_quantity,0)>coalesce(balances.accounted_quantity,0)
 ) then raise exception 'Rework materials must be consumed, returned or written off before completion' using errcode='23514'; end if;
 update public.production_rework_orders set status='completed',completed_quantity=rework_quantity,completed_at=now(),completion_notes=p_notes where id=p_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(rw.organization_id,rw.branch_id,auth.uid(),'quality.rework.completed','production_rework_orders',p_id,
  jsonb_build_object('status',rw.status),jsonb_build_object('status','completed','completed_quantity',rw.rework_quantity,
   'additional_cost_base',rw.additional_cost_base,'requires_reinspection',true));
end $function$


CREATE OR REPLACE FUNCTION private.create_quality_defect_code_impl(p_organization_id uuid, p_code text, p_name_ar text, p_name_en text, p_category text, p_severity text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_id uuid;v_active boolean;v_code text:=upper(trim(p_code));
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_org_permission(array['quality.catalog.manage'],p_organization_id) then raise exception 'Permission denied' using errcode='42501'; end if;
 if nullif(trim(p_code),'') is null or nullif(trim(p_name_ar),'') is null or nullif(trim(p_name_en),'') is null or p_category not in('fabric','cutting','sewing','measurement','color','printing','finishing','other') or p_severity not in('low','medium','high','critical') then raise exception 'Defect code details are invalid' using errcode='22023'; end if;
 select id,is_active into v_id,v_active from public.quality_defect_codes where organization_id=p_organization_id and code=v_code for update;
 if found then
  if v_active then raise exception 'Defect code already exists and is active' using errcode='23505'; end if;
  update public.quality_defect_codes set is_active=true where id=v_id;
  insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(p_organization_id,auth.uid(),'quality.defect_code.reactivated','quality_defect_codes',v_id,jsonb_build_object('is_active',false),jsonb_build_object('is_active',true));
  return v_id;
 end if;
 insert into public.quality_defect_codes(organization_id,code,name_ar,name_en,category,default_severity) values(p_organization_id,v_code,trim(p_name_ar),trim(p_name_en),p_category,p_severity) returning id into v_id;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,after_data) values(p_organization_id,auth.uid(),'quality.defect_code.created','quality_defect_codes',v_id,jsonb_build_object('code',v_code,'category',p_category,'default_severity',p_severity));
 return v_id;
end $function$


CREATE OR REPLACE FUNCTION private.create_quality_inspection_impl(p_source_type text, p_source_id uuid, p_number text, p_qty numeric, p_type text, p_inspector text, p_at timestamp with time zone, p_previous uuid, p_rework uuid, p_notes text, p_defects jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_org uuid;v_branch uuid;v_id uuid;d jsonb;v_code public.quality_defect_codes%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_qty is null or p_qty<=0 or nullif(trim(p_number),'') is null or p_type not in ('full','sample','reinspection')
  or jsonb_typeof(coalesce(p_defects,'[]'::jsonb))<>'array' then raise exception 'Inspection details are invalid' using errcode='22023'; end if;
 if p_source_type='production_order' then
  select organization_id,branch_id into v_org,v_branch from public.production_orders where id=p_source_id;
  if not found or not private.has_permission('quality.inspect',v_branch) then raise exception 'Production order not found or permission denied' using errcode='42501'; end if;
 elsif p_source_type='subcontract_job' then
  select organization_id,branch_id into v_org,v_branch from public.subcontract_jobs where id=p_source_id;
  if not found or not private.has_permission('quality.inspect',v_branch) then raise exception 'Subcontract job not found or permission denied' using errcode='42501'; end if;
 else raise exception 'Unsupported quality source' using errcode='22023'; end if;
 if p_type='reinspection' then
  if p_previous is null or p_rework is null then raise exception 'Reinspection must reference original inspection and rework order' using errcode='22023'; end if;
  perform 1 from public.production_rework_orders rw where rw.id=p_rework and rw.source_inspection_id=p_previous
   and rw.source_type=p_source_type and rw.source_id=p_source_id and rw.status='completed' and rw.reinspection_id is null
   and rw.completed_quantity=rw.rework_quantity for update;
  if not found then raise exception 'Completed, unreinspected rework order is required' using errcode='23514'; end if;
  if p_qty<>(select rework_quantity from public.production_rework_orders where id=p_rework) then raise exception 'Reinspection quantity must equal completed rework quantity' using errcode='23514'; end if;
 elsif p_previous is not null or p_rework is not null then raise exception 'Initial inspection cannot reference a previous inspection' using errcode='22023'; end if;
 insert into public.quality_inspections(organization_id,branch_id,source_type,source_id,inspection_number,inspection_type,presented_quantity,
  inspector_id,inspector_name,inspected_at,previous_inspection_id,rework_order_id,notes,created_by)
 values(v_org,v_branch,p_source_type,p_source_id,upper(trim(p_number)),p_type,p_qty,auth.uid(),nullif(trim(p_inspector),''),coalesce(p_at,now()),
  p_previous,p_rework,p_notes,auth.uid()) returning id into v_id;
 for d in select value from jsonb_array_elements(coalesce(p_defects,'[]'::jsonb)) loop
  select * into v_code from public.quality_defect_codes where id=(d->>'defect_code_id')::uuid and organization_id=v_org and is_active;
  if not found then raise exception 'Defect code is inactive or outside organization' using errcode='22023'; end if;
  if coalesce((d->>'affected_quantity')::numeric,0)<=0 or (d->>'affected_quantity')::numeric>p_qty then raise exception 'Defect quantity is invalid' using errcode='23514'; end if;
  insert into public.quality_inspection_defects(inspection_id,defect_code_id,affected_quantity,severity,operation_stage,defect_location,notes)
  values(v_id,v_code.id,(d->>'affected_quantity')::numeric,coalesce(d->>'severity',v_code.default_severity),
   nullif(d->>'operation_stage',''),nullif(d->>'defect_location',''),nullif(d->>'notes',''));
 end loop;
 if p_rework is not null then update public.production_rework_orders set reinspection_id=v_id where id=p_rework; end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_org,v_branch,auth.uid(),'quality.inspection.created','quality_inspections',v_id,jsonb_build_object('source_type',p_source_type,'source_id',p_source_id,'presented_quantity',p_qty,'inspection_type',p_type));
 return v_id;
end $function$


CREATE OR REPLACE FUNCTION private.deactivate_quality_defect_code_impl(p_defect_code_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare d public.quality_defect_codes%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into d from public.quality_defect_codes where id=p_defect_code_id for update;
 if not found then raise exception 'Defect code not found' using errcode='P0002'; end if;
 if not private.has_org_permission(array['quality.catalog.manage'],d.organization_id) then raise exception 'Permission denied' using errcode='42501'; end if;
 update public.quality_defect_codes set is_active=false where id=p_defect_code_id;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(d.organization_id,auth.uid(),'quality.defect_code.deactivated','quality_defect_codes',p_defect_code_id,
 jsonb_build_object('is_active',true),jsonb_build_object('is_active',false));
end $function$


CREATE OR REPLACE FUNCTION private.finalize_quality_inspection_impl(p_id uuid, p_accepted numeric, p_rework numeric, p_scrapped numeric, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare i public.quality_inspections%rowtype; v_rw uuid; v_no text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into i from public.quality_inspections where id=p_id for update;
 if not found then raise exception 'Inspection not found' using errcode='P0002'; end if;
 if not private.has_permission('quality.approve',i.branch_id)
 then raise exception 'Permission denied' using errcode='42501'; end if;
 if i.status<>'draft' then raise exception 'Only draft inspections can be finalized' using errcode='22023'; end if;
 if p_accepted is null or p_rework is null or p_scrapped is null or p_accepted<0 or p_rework<0 or p_scrapped<0
 or p_accepted+p_rework+p_scrapped<>i.presented_quantity
 then raise exception 'Accepted, rework and scrapped quantities must exactly reconcile presented quantity %',i.presented_quantity using errcode='23514'; end if;
 if p_accepted>0 then
  insert into public.quality_dispositions(inspection_id,decision,quantity,reason,created_by)
  values(p_id,'accepted',p_accepted,p_reason,auth.uid());
 end if;
 if p_rework>0 then
  insert into public.quality_dispositions(inspection_id,decision,quantity,reason,created_by)
  values(p_id,'rework',p_rework,p_reason,auth.uid());
 end if;
 if p_scrapped>0 then
  insert into public.quality_dispositions(inspection_id,decision,quantity,reason,created_by)
  values(p_id,'scrapped',p_scrapped,p_reason,auth.uid());
 end if;
 update public.quality_inspections set status='finalized' where id=p_id;
 if p_rework>0 then
  v_no:='RW-'||to_char(current_date,'YYYYMMDD')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  insert into public.production_rework_orders(organization_id,branch_id,source_type,source_id,source_inspection_id,source_disposition_id,rework_number,rework_quantity,created_by)
  select i.organization_id,i.branch_id,i.source_type,i.source_id,p_id,d.id,v_no,p_rework,auth.uid()
  from public.quality_dispositions d where d.inspection_id=p_id and d.decision='rework' returning id into v_rw;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(i.organization_id,i.branch_id,auth.uid(),'quality.inspection.finalized','quality_inspections',p_id,
 jsonb_build_object('status','draft'),jsonb_build_object('status','finalized','accepted',p_accepted,'rework',p_rework,'scrapped',p_scrapped,
 'rework_order_id',v_rw,'inspection_type',i.inspection_type,'previous_inspection_id',i.previous_inspection_id));
end $function$


CREATE OR REPLACE FUNCTION private.quality_inspection_for_receipt(p_source_type text, p_source_id uuid, p_received numeric, p_accepted numeric, p_scrapped numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_id uuid;v_count integer;v_branch uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_source_type='production_order' then
  select branch_id into v_branch from public.production_orders where id=p_source_id;
  if not found or not private.has_permission('quality.view',v_branch) then raise exception 'Production order not found or permission denied' using errcode='42501'; end if;
 elsif p_source_type='subcontract_job' then
  select branch_id into v_branch from public.subcontract_jobs where id=p_source_id;
  if not found or not private.has_permission('quality.view',v_branch) then raise exception 'Subcontract job not found or permission denied' using errcode='42501'; end if;
 else raise exception 'Unsupported quality source' using errcode='22023'; end if;
 if p_received is null or p_accepted is null or p_scrapped is null or p_received<=0 or p_accepted<0 or p_scrapped<0 or p_accepted+p_scrapped<>p_received then
  raise exception 'Receipt quantities do not reconcile' using errcode='23514'; end if;
 select count(*),(array_agg(i.id order by i.inspected_at desc))[1] into v_count,v_id
 from public.quality_inspections i where i.source_type=p_source_type and i.source_id=p_source_id and i.status='finalized'
 and not exists(select 1 from public.quality_receipt_links l where l.inspection_id=i.id)
 and coalesce((select sum(d.quantity) from public.quality_dispositions d where d.inspection_id=i.id and d.decision='accepted'),0)=p_accepted
 and coalesce((select sum(d.quantity) from public.quality_dispositions d where d.inspection_id=i.id and d.decision='scrapped'),0)=p_scrapped;
 if v_count=0 then raise exception 'A finalized quality inspection matching accepted and scrapped quantities is required before stock receipt' using errcode='23514'; end if;
 if v_count>1 then raise exception 'More than one matching inspection exists; resolve batch ambiguity' using errcode='23514'; end if;
 perform 1 from public.quality_inspections where id=v_id for update;
 return v_id;
end $function$


CREATE OR REPLACE FUNCTION private.record_quality_rework_materials_impl(p_rework_order_id uuid, p_lines jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
 rw public.production_rework_orders%rowtype;
 ln jsonb;
 v_ref text;v_type text;v_product uuid;v_variant uuid;v_qty numeric;v_wh uuid;v_unit text;
 v_cost numeric;v_available numeric;v_issued numeric;v_used numeric;v_movement uuid;
 v_existing public.quality_rework_material_transactions%rowtype;v_movement_type text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then
  raise exception 'At least one rework material line is required' using errcode='22023';
 end if;
 select * into rw from public.production_rework_orders where id=p_rework_order_id for update;
 if not found then raise exception 'Rework order not found' using errcode='P0002'; end if;
 if not private.has_permission('quality.rework.manage',rw.branch_id) then raise exception 'Permission denied' using errcode='42501'; end if;
 if rw.status not in ('open','in_progress') then raise exception 'Rework order is not open for material transactions' using errcode='22023'; end if;
 for ln in select value from jsonb_array_elements(p_lines) loop
  v_ref:=nullif(trim(ln->>'reference_code'),'');v_type:=ln->>'movement_type';
  v_product:=nullif(ln->>'product_id','')::uuid;v_variant:=nullif(ln->>'variant_id','')::uuid;
  v_qty:=nullif(ln->>'quantity','')::numeric;v_wh:=nullif(ln->>'warehouse_id','')::uuid;
  if v_ref is null or length(v_ref)>100 or v_type is null or v_type not in ('issued','returned','consumed','waste')
    or v_product is null or v_qty is null or v_qty<=0 then
   raise exception 'Rework material line is invalid' using errcode='22023';
  end if;
  select * into v_existing from public.quality_rework_material_transactions where rework_order_id=rw.id and reference_code=v_ref;
  if found then
   if v_existing.movement_type<>v_type or v_existing.product_id<>v_product
    or v_existing.variant_id is distinct from v_variant or v_existing.quantity<>v_qty or v_existing.warehouse_id is distinct from v_wh then
    raise exception 'Rework material reference was already used with different values' using errcode='23505';
   end if;
   continue;
  end if;
  select base_unit into v_unit from public.products where id=v_product and organization_id=rw.organization_id and is_active;
  if not found then raise exception 'Rework material product is inactive or outside the organization' using errcode='23503'; end if;
  if v_variant is not null and not exists(select 1 from public.product_variants where id=v_variant and product_id=v_product) then
   raise exception 'Rework material variant does not belong to the product' using errcode='23503';
  end if;
  if v_type='issued' then
   if v_wh is null or not exists(select 1 from public.warehouses where id=v_wh and branch_id=rw.branch_id and is_active) then
    raise exception 'A valid issue warehouse is required' using errcode='22023';
   end if;
   perform pg_advisory_xact_lock(hashtextextended(v_wh::text||':'||v_product::text||':'||coalesce(v_variant::text,''),0));
   select coalesce(sum(quantity_in-quantity_out),0) into v_available from public.stock_movements
    where warehouse_id=v_wh and product_id=v_product and variant_id is not distinct from v_variant;
   if v_available<v_qty then raise exception 'Insufficient stock for rework material: available %, required %',v_available,v_qty using errcode='23514'; end if;
   select case when coalesce(sum(quantity_in-quantity_out),0)>0
    then greatest(0,sum((quantity_in-quantity_out)*unit_cost)/sum(quantity_in-quantity_out)) else 0 end
    into v_cost from public.stock_movements where warehouse_id=v_wh and product_id=v_product and variant_id is not distinct from v_variant;
   v_movement_type:=case when rw.source_type='production_order' then 'production_issue' else 'subcontract_sent' end;
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,production_order_id,subcontract_job_id,production_rework_order_id)
   values(rw.organization_id,rw.branch_id,v_wh,v_product,v_variant,now(),v_movement_type,0,v_qty,v_cost,auth.uid(),v_qty,v_unit,1,
    case when rw.source_type='production_order' then rw.source_id end,case when rw.source_type='subcontract_job' then rw.source_id end,rw.id)
   returning id into v_movement;
  elsif v_type='returned' then
   if v_wh is null or not exists(select 1 from public.warehouses where id=v_wh and branch_id=rw.branch_id and is_active) then
    raise exception 'A valid return warehouse is required' using errcode='22023';
   end if;
   select coalesce(sum(quantity),0),case when coalesce(sum(quantity),0)>0 then sum(quantity*unit_cost)/sum(quantity) else 0 end
    into v_issued,v_cost from public.quality_rework_material_transactions
    where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant and movement_type='issued';
   select coalesce(sum(quantity),0) into v_used from public.quality_rework_material_transactions
    where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant
      and movement_type in ('returned','consumed','waste');
   if v_issued-v_used<v_qty then raise exception 'Rework return exceeds the unaccounted issued balance' using errcode='23514'; end if;
   v_movement_type:=case when rw.source_type='production_order' then 'production_return' else 'subcontract_return' end;
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,production_order_id,subcontract_job_id,production_rework_order_id)
   values(rw.organization_id,rw.branch_id,v_wh,v_product,v_variant,now(),v_movement_type,v_qty,0,v_cost,auth.uid(),v_qty,v_unit,1,
    case when rw.source_type='production_order' then rw.source_id end,case when rw.source_type='subcontract_job' then rw.source_id end,rw.id)
   returning id into v_movement;
  else
   select coalesce(sum(quantity),0) into v_issued from public.quality_rework_material_transactions
    where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant and movement_type='issued';
   select coalesce(sum(quantity),0) into v_used from public.quality_rework_material_transactions
    where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant
      and movement_type in ('returned','consumed','waste');
   if v_issued-v_used<v_qty then raise exception 'Rework material usage exceeds the issued balance' using errcode='23514'; end if;
   select coalesce(sum(quantity*unit_cost)/nullif(sum(quantity),0),0) into v_cost from public.quality_rework_material_transactions
    where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant and movement_type='issued';
   v_movement:=null;v_wh:=null;
  end if;
  insert into public.quality_rework_material_transactions(rework_order_id,reference_code,movement_type,product_id,variant_id,quantity,
   unit_code,unit_cost,warehouse_id,stock_movement_id,transaction_date,notes,created_by)
  values(rw.id,v_ref,v_type,v_product,v_variant,v_qty,v_unit,coalesce(v_cost,0),v_wh,v_movement,current_date,nullif(ln->>'notes',''),auth.uid());
 end loop;
 update public.production_rework_orders set status='in_progress' where id=rw.id and status='open';
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(rw.organization_id,rw.branch_id,auth.uid(),'quality.rework.materials_recorded','production_rework_orders',rw.id,
  jsonb_build_object('line_count',jsonb_array_length(p_lines)));
end $function$


CREATE OR REPLACE FUNCTION private.set_quality_rework_cost_center_impl(p_rework_order_id uuid, p_cost_center_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare rw public.production_rework_orders%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into rw from public.production_rework_orders where id=p_rework_order_id for update;
 if not found then raise exception 'Rework order not found' using errcode='P0002'; end if;
 if not private.has_permission('quality.rework.manage',rw.branch_id) then
  raise exception 'Permission denied' using errcode='42501';
 end if;
 if rw.status not in ('open','in_progress') then raise exception 'Cost center is locked after rework completion' using errcode='22023'; end if;
 if exists(select 1 from public.quality_rework_material_transactions where rework_order_id=rw.id)
  or exists(select 1 from public.production_cost_entries where production_rework_order_id=rw.id)
  or exists(select 1 from public.subcontract_job_costs where production_rework_order_id=rw.id) then
  raise exception 'Cost center must be assigned before recording rework materials or costs' using errcode='22023';
 end if;
 if p_cost_center_id is not null and not exists(
  select 1 from public.cost_centers where id=p_cost_center_id and branch_id=rw.branch_id and is_active
 ) then raise exception 'Cost center must be active and belong to the rework branch' using errcode='23503'; end if;
 update public.production_rework_orders set cost_center_id=p_cost_center_id where id=rw.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(rw.organization_id,rw.branch_id,auth.uid(),'quality.rework.cost_center_assigned','production_rework_orders',rw.id,
  jsonb_build_object('cost_center_id',rw.cost_center_id),jsonb_build_object('cost_center_id',p_cost_center_id));
end $function$;

drop policy if exists quality_defect_codes_select on public.quality_defect_codes;
create policy quality_defect_codes_select on public.quality_defect_codes for select to authenticated
 using(private.has_org_permission(array['quality.view'],organization_id));

drop policy if exists quality_inspections_select on public.quality_inspections;
create policy quality_inspections_select on public.quality_inspections for select to authenticated
 using(private.has_permission('quality.view',branch_id));

drop policy if exists quality_inspection_defects_select on public.quality_inspection_defects;
create policy quality_inspection_defects_select on public.quality_inspection_defects for select to authenticated
 using(exists(select 1 from public.quality_inspections i where i.id=inspection_id and private.has_permission('quality.view',i.branch_id)));

drop policy if exists quality_dispositions_select on public.quality_dispositions;
create policy quality_dispositions_select on public.quality_dispositions for select to authenticated
 using(exists(select 1 from public.quality_inspections i where i.id=inspection_id and private.has_permission('quality.view',i.branch_id)));

drop policy if exists production_rework_orders_select on public.production_rework_orders;
create policy production_rework_orders_select on public.production_rework_orders for select to authenticated
 using(private.has_permission('quality.view',branch_id));

drop policy if exists quality_receipt_links_select on public.quality_receipt_links;
create policy quality_receipt_links_select on public.quality_receipt_links for select to authenticated
 using(private.has_permission('quality.view',case when source_type='production_order'
  then (select branch_id from public.production_orders where id=source_id)
  else (select branch_id from public.subcontract_jobs where id=source_id) end));

drop policy if exists quality_rework_material_transactions_select on public.quality_rework_material_transactions;
create policy quality_rework_material_transactions_select on public.quality_rework_material_transactions for select to authenticated
 using(private.has_permission('quality.view',branch_id));

drop policy if exists quality_rework_production_costs_select on public.production_cost_entries;
create policy quality_rework_production_costs_select on public.production_cost_entries for select to authenticated
 using(production_rework_order_id is not null and private.has_permission('quality.view',branch_id));

drop policy if exists quality_rework_subcontract_costs_select on public.subcontract_job_costs;
create policy quality_rework_subcontract_costs_select on public.subcontract_job_costs for select to authenticated
 using(production_rework_order_id is not null and private.has_permission('quality.view',branch_id));

create or replace function private.get_my_quality_access_impl(p_branch_id uuid)
returns table(can_view boolean,can_inspect boolean,can_approve boolean,can_rework boolean,can_manage_catalog boolean)
language plpgsql stable security definer set search_path=''
as $function$
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.is_active) then raise exception 'User is inactive' using errcode='42501'; end if;
 if not exists(select 1 from public.user_branch_access a where a.user_id=auth.uid() and a.branch_id=p_branch_id) then raise exception 'Branch access is not assigned' using errcode='42501'; end if;
 return query select
  private.has_permission('quality.view',p_branch_id),
  private.has_permission('quality.inspect',p_branch_id),
  private.has_permission('quality.approve',p_branch_id),
  private.has_permission('quality.rework.manage',p_branch_id),
  private.has_permission('quality.catalog.manage',p_branch_id);
end;
$function$;

create or replace function public.get_my_quality_access(p_branch_id uuid)
returns table(can_view boolean,can_inspect boolean,can_approve boolean,can_rework boolean,can_manage_catalog boolean)
language sql stable set search_path='public','private','pg_temp'
as $function$ select * from private.get_my_quality_access_impl($1); $function$;
revoke all on function public.get_my_quality_access(uuid) from public,anon;
grant execute on function public.get_my_quality_access(uuid) to authenticated;
revoke all on function private.get_my_quality_access_impl(uuid) from public,anon;
grant execute on function private.get_my_quality_access_impl(uuid) to authenticated;

grant execute on function
 private.create_quality_inspection_impl(text,uuid,text,numeric,text,text,timestamptz,uuid,uuid,text,jsonb),
 private.finalize_quality_inspection_impl(uuid,numeric,numeric,numeric,text),
 private.cancel_quality_inspection_impl(uuid,text),
 private.create_quality_defect_code_impl(uuid,text,text,text,text,text),
 private.deactivate_quality_defect_code_impl(uuid),
 private.complete_quality_rework_impl(uuid,text),
 private.record_quality_rework_materials_impl(uuid,jsonb),
 private.add_quality_rework_cost_impl(uuid,text,text,numeric,text,numeric,date),
 private.set_quality_rework_cost_center_impl(uuid,uuid),
 private.quality_inspection_for_receipt(text,uuid,numeric,numeric,numeric)
to authenticated;
