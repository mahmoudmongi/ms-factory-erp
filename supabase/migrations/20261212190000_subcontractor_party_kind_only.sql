-- Separate the parties: only a party classified as factory/workshop
-- (party_kind = 'subcontractor', labelled "مصنع / ورشة تشغيل" in Parties)
-- may execute subcontract work. Customers and suppliers are no longer
-- accepted as the contracted factory of a subcontract job or as the
-- executing party of an external operation stage, matching the pickers
-- in SubcontractingPage and ProductionStagesPage. Bodies below are the
-- latest definitions (20261206210000, 20261204141836, 20261204202536)
-- with only the party-kind predicate (and its message) changed; the
-- hardened empty search_path of create_subcontract_job_with_variant_impl
-- (20261208062931) is preserved.

create or replace function private.create_subcontract_job_with_variant_impl(
  p_organization_id uuid,p_branch_id uuid,p_job_number text,p_subcontractor_id uuid,p_product_id uuid,p_variant_id uuid,
  p_planned_quantity numeric,p_expected_return_date date,p_materials jsonb
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_party public.parties%rowtype;v_product public.products%rowtype;v_id uuid;v_line jsonb;v_material public.products%rowtype;
  v_material_variant_id uuid;v_unit text;v_factor numeric;v_base_quantity numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not private.has_permission('subcontracting.manage',p_branch_id) then raise exception 'You do not have permission to create subcontract jobs' using errcode='42501'; end if;
  if not exists(select 1 from public.branches where id=p_branch_id and organization_id=p_organization_id) then
    raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
  select * into v_party from public.parties where id=p_subcontractor_id and organization_id=p_organization_id and is_active
    and party_kind='subcontractor';
  if not found then raise exception 'Subcontractor is invalid or inactive' using errcode='22023'; end if;
  select * into v_product from public.products where id=p_product_id and organization_id=p_organization_id and is_active and product_kind='finished_good';
  if not found then raise exception 'Subcontracted output must be an active finished good' using errcode='22023'; end if;
  if p_variant_id is not null and not exists(select 1 from public.product_variants where id=p_variant_id and product_id=p_product_id) then
    raise exception 'Selected output variant does not belong to the finished product' using errcode='22023'; end if;
  if p_planned_quantity<=0 or nullif(trim(p_job_number),'') is null or jsonb_typeof(coalesce(p_materials,'[]'::jsonb))<>'array'
    or jsonb_array_length(coalesce(p_materials,'[]'::jsonb))=0 then
    raise exception 'Subcontract job and material details are required' using errcode='22023'; end if;
  insert into public.subcontract_jobs(organization_id,branch_id,job_number,subcontractor_id,product_id,variant_id,planned_quantity,status,expected_return_date)
  values(p_organization_id,p_branch_id,upper(trim(p_job_number)),p_subcontractor_id,p_product_id,p_variant_id,p_planned_quantity,'draft',p_expected_return_date)
  returning id into v_id;
  for v_line in select value from jsonb_array_elements(p_materials) loop
    select * into v_material from public.products where id=(v_line->>'material_product_id')::uuid and organization_id=p_organization_id and is_active;
    if not found or v_material.id=p_product_id then raise exception 'Subcontract material is invalid' using errcode='22023'; end if;
    if coalesce((v_line->>'quantity')::numeric,0)<=0 then raise exception 'Planned material quantity must be positive' using errcode='22023'; end if;
    v_material_variant_id:=nullif(v_line->>'variant_id','')::uuid;
    if v_material_variant_id is not null and not exists(select 1 from public.product_variants where id=v_material_variant_id and product_id=v_material.id) then
      raise exception 'Material variant does not belong to its material product' using errcode='22023'; end if;
    v_unit:=coalesce(nullif(v_line->>'unit_code',''),v_material.base_unit);
    if v_unit=v_material.base_unit then v_factor:=1;
    else select pu.conversion_to_base into v_factor from public.product_units pu where pu.product_id=v_material.id and pu.unit_code=v_unit;
      if not found or v_factor<=0 then raise exception 'Selected subcontract material unit is not configured for this product' using errcode='22023'; end if;
    end if;
    v_base_quantity:=round((v_line->>'quantity')::numeric*v_factor,6);
    insert into public.subcontract_job_materials(subcontract_job_id,material_product_id,variant_id,unit_code,planned_quantity,source_unit_code,conversion_to_base)
    values(v_id,v_material.id,v_material_variant_id,v_material.base_unit,v_base_quantity,v_unit,v_factor);
  end loop;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(p_organization_id,p_branch_id,auth.uid(),'subcontract_job.created','subcontract_jobs',v_id,
    jsonb_build_object('status','draft','planned_quantity',p_planned_quantity,'product_id',p_product_id,'variant_id',p_variant_id));
  return v_id;
end $$;

create or replace function private.create_external_production_operation_impl(p_order_id uuid,p_operation_code text,p_name_ar text,p_name_en text,p_sequence_no integer,p_planned_quantity numeric,p_contractor_party_id uuid,p_service_notes text default null)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_order public.production_orders%rowtype;v_party public.parties%rowtype;v_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_order from public.production_orders where id=p_order_id for update;
  if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
  if not private.has_permission('production.manage',v_order.branch_id) then raise exception 'Production management permission required' using errcode='42501'; end if;
  if v_order.status not in ('draft','released','in_progress') or exists(select 1 from public.production_receipts where production_order_id=p_order_id) then raise exception 'Operations cannot be added after final production receipt' using errcode='22023'; end if;
  select * into v_party from public.parties where id=p_contractor_party_id and organization_id=v_order.organization_id and is_active and party_kind='subcontractor';
  if not found then raise exception 'Choose an active factory/workshop in this organization' using errcode='22023'; end if;
  if nullif(trim(p_operation_code),'') is null or nullif(trim(p_name_ar),'') is null or p_sequence_no<=0 or p_planned_quantity<=0 or p_planned_quantity>v_order.planned_quantity then
    raise exception 'Operation details or planned quantity are invalid' using errcode='22023'; end if;
  if exists(select 1 from public.production_operations where production_order_id=p_order_id and sequence_no=p_sequence_no) then raise exception 'Operation sequence number already exists' using errcode='23505'; end if;
  insert into public.production_operations(production_order_id,operation_code,name_ar,name_en,sequence_no,planned_quantity,completed_quantity,status,operation_type,contractor_party_id,service_notes)
  values(p_order_id,trim(p_operation_code),trim(p_name_ar),nullif(trim(p_name_en),''),p_sequence_no,p_planned_quantity,0,'pending','external',p_contractor_party_id,nullif(trim(p_service_notes),'')) returning id into v_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_order.organization_id,v_order.branch_id,auth.uid(),'production.external_operation.created','production_operations',v_id,jsonb_build_object('operation_code',p_operation_code,'contractor_id',p_contractor_party_id,'planned_quantity',p_planned_quantity));
  return v_id;
end;$function$;

create or replace function private.create_external_subcontract_operation_impl(
  p_job_id uuid,p_operation_code text,p_name_ar text,p_name_en text,
  p_sequence_no integer,p_planned_quantity numeric,p_contractor_party_id uuid,
  p_service_notes text default null
) returns uuid
language plpgsql security definer set search_path=''
as $function$
declare v_job public.subcontract_jobs%rowtype; v_party public.parties%rowtype; v_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_job from public.subcontract_jobs where id=p_job_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
  if not private.has_permission('subcontracting.manage',v_job.branch_id) then
    raise exception 'Subcontracting management permission required' using errcode='42501';
  end if;
  if v_job.status not in ('draft','in_progress') or exists(
    select 1 from public.subcontract_job_receipts where subcontract_job_id=p_job_id
  ) then raise exception 'External stages cannot be added after output receipt' using errcode='22023'; end if;
  select * into v_party from public.parties
    where id=p_contractor_party_id and organization_id=v_job.organization_id
      and is_active and party_kind='subcontractor';
  if not found then raise exception 'Choose an active factory/workshop in this organization' using errcode='22023'; end if;
  if nullif(trim(p_operation_code),'') is null or nullif(trim(p_name_ar),'') is null
    or p_sequence_no<=0 or p_planned_quantity<=0 or p_planned_quantity>v_job.planned_quantity then
    raise exception 'External operation details or quantity are invalid' using errcode='22023';
  end if;
  if exists(select 1 from public.production_operations where subcontract_job_id=p_job_id and sequence_no=p_sequence_no) then
    raise exception 'Operation sequence number already exists' using errcode='23505';
  end if;
  insert into public.production_operations(
    subcontract_job_id,operation_code,name_ar,name_en,sequence_no,planned_quantity,
    completed_quantity,status,operation_type,contractor_party_id,service_notes
  ) values(
    p_job_id,trim(p_operation_code),trim(p_name_ar),nullif(trim(p_name_en),''),p_sequence_no,
    p_planned_quantity,0,'pending','external',p_contractor_party_id,nullif(trim(p_service_notes),'')
  ) returning id into v_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontracting.external_operation.created',
    'production_operations',v_id,jsonb_build_object('job_id',p_job_id,'operation_code',p_operation_code,
    'contractor_id',p_contractor_party_id,'planned_quantity',p_planned_quantity));
  return v_id;
end;
$function$;

revoke all on function private.create_subcontract_job_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb) from public,anon;
revoke all on function private.create_external_production_operation_impl(uuid,text,text,text,integer,numeric,uuid,text) from public,anon;
revoke all on function private.create_external_subcontract_operation_impl(uuid,text,text,text,integer,numeric,uuid,text) from public,anon;
grant execute on function private.create_subcontract_job_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb) to authenticated;
grant execute on function private.create_external_production_operation_impl(uuid,text,text,text,integer,numeric,uuid,text) to authenticated;
grant execute on function private.create_external_subcontract_operation_impl(uuid,text,text,text,integer,numeric,uuid,text) to authenticated;
