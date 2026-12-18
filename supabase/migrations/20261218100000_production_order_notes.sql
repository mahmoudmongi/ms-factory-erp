-- Add an optional notes field to production orders and subcontract jobs,
-- exposed as a table column and accepted by the creation RPCs. Existing
-- permission, party-kind, unit and variant guards are preserved.

alter table public.production_orders add column if not exists notes text;
alter table public.subcontract_jobs add column if not exists notes text;

-- Drop the old creation wrappers before their implementations so the new
-- optional p_notes parameter replaces each signature without creating an
-- ambiguous overload for callers that omit p_notes.
drop function if exists public.create_production_order_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date);
drop function if exists public.create_production_order(uuid,uuid,text,uuid,uuid,numeric,date,date);
drop function if exists private.create_production_order_impl(uuid,uuid,text,uuid,uuid,numeric,date,date);
drop function if exists private.create_production_order_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date);

create or replace function private.create_production_order_with_variant_impl(
  p_organization_id uuid,p_branch_id uuid,p_order_number text,p_product_id uuid,
  p_variant_id uuid,p_bom_id uuid,p_planned_quantity numeric,p_planned_start date,p_planned_end date,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path to 'public','private','pg_temp'
as $function$
declare v_product public.products%rowtype;v_bom public.boms%rowtype;v_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not private.has_permission('production.manage',p_branch_id) then
    raise exception 'You do not have permission to create production orders' using errcode='42501';
  end if;
  if not exists(select 1 from public.branches where id=p_branch_id and organization_id=p_organization_id) then
    raise exception 'Branch does not belong to organization' using errcode='22023';
  end if;
  select * into v_product from public.products
  where id=p_product_id and organization_id=p_organization_id and is_active and product_kind='finished_good';
  if not found then raise exception 'Production output product is invalid' using errcode='22023'; end if;
  if p_variant_id is not null and not exists(
    select 1 from public.product_variants where id=p_variant_id and product_id=p_product_id
  ) then raise exception 'Production output variant does not belong to its product' using errcode='22023'; end if;
  select * into v_bom from public.boms
  where id=p_bom_id and product_id=p_product_id and variant_id is not distinct from p_variant_id and is_active;
  if not found then raise exception 'An active BOM for this product and variant is required' using errcode='22023'; end if;
  if p_planned_quantity<=0 or nullif(trim(p_order_number),'') is null
     or char_length(btrim(coalesce(p_notes,'')))>1000
     or (p_planned_start is not null and p_planned_end is not null and p_planned_start>p_planned_end) then
    raise exception 'Production order details are invalid' using errcode='22023';
  end if;
  insert into public.production_orders(
    organization_id,branch_id,order_number,product_id,variant_id,bom_id,
    planned_quantity,status,planned_start,planned_end,notes
  ) values(
    p_organization_id,p_branch_id,upper(trim(p_order_number)),p_product_id,p_variant_id,p_bom_id,
    p_planned_quantity,'draft',p_planned_start,p_planned_end,nullif(trim(p_notes),'')
  ) returning id into v_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(p_organization_id,p_branch_id,auth.uid(),'production_order.created','production_orders',v_id,
    jsonb_build_object('status','draft','planned_quantity',p_planned_quantity,'variant_id',p_variant_id));
  return v_id;
end
$function$;

revoke all on function private.create_production_order_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date,text)
  from public,anon,authenticated;
grant execute on function private.create_production_order_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date,text)
  to authenticated;

create or replace function private.create_production_order_impl(
  p_organization_id uuid,p_branch_id uuid,p_order_number text,p_product_id uuid,
  p_bom_id uuid,p_planned_quantity numeric,p_planned_start date,p_planned_end date,
  p_notes text default null
) returns uuid
language sql security definer set search_path to 'public','private','pg_temp'
as $function$
  select private.create_production_order_with_variant_impl(
    p_organization_id,p_branch_id,p_order_number,p_product_id,null,p_bom_id,
    p_planned_quantity,p_planned_start,p_planned_end,p_notes
  );
$function$;

revoke all on function private.create_production_order_impl(uuid,uuid,text,uuid,uuid,numeric,date,date,text) from public,anon;
grant execute on function private.create_production_order_impl(uuid,uuid,text,uuid,uuid,numeric,date,date,text) to authenticated;

create or replace function public.create_production_order(
  p_organization_id uuid,p_branch_id uuid,p_order_number text,p_product_id uuid,p_bom_id uuid,
  p_planned_quantity numeric,p_planned_start date default null,p_planned_end date default null,
  p_notes text default null
) returns uuid language sql set search_path to 'public','private','pg_temp'
as $function$
  select private.create_production_order_impl(
    p_organization_id,p_branch_id,p_order_number,p_product_id,p_bom_id,
    p_planned_quantity,p_planned_start,p_planned_end,p_notes
  );
$function$;
revoke all on function public.create_production_order(uuid,uuid,text,uuid,uuid,numeric,date,date,text) from public,anon;
grant execute on function public.create_production_order(uuid,uuid,text,uuid,uuid,numeric,date,date,text) to authenticated;

create or replace function public.create_production_order_with_variant(
  p_organization_id uuid,p_branch_id uuid,p_order_number text,p_product_id uuid,
  p_variant_id uuid,p_bom_id uuid,p_planned_quantity numeric,p_planned_start date,p_planned_end date,
  p_notes text default null
) returns uuid
language sql set search_path to 'public','private','pg_temp'
as $function$
  select private.create_production_order_with_variant_impl(
    p_organization_id,p_branch_id,p_order_number,p_product_id,p_variant_id,p_bom_id,
    p_planned_quantity,p_planned_start,p_planned_end,p_notes
  );
$function$;
revoke all on function public.create_production_order_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date,text)
  from public,anon;
grant execute on function public.create_production_order_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date,text)
  to authenticated;

-- Subcontract job creation RPCs: same optional notes parameter and guards.
drop function if exists public.create_subcontract_job_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb);
drop function if exists public.create_subcontract_job(uuid,uuid,text,uuid,uuid,numeric,date,jsonb);
drop function if exists private.create_subcontract_job_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb);
drop function if exists private.create_subcontract_job_impl(uuid,uuid,text,uuid,uuid,numeric,date,jsonb);

create or replace function private.create_subcontract_job_with_variant_impl(
  p_organization_id uuid,p_branch_id uuid,p_job_number text,p_subcontractor_id uuid,p_product_id uuid,p_variant_id uuid,
  p_planned_quantity numeric,p_expected_return_date date,p_materials jsonb,
  p_notes text default null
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
    or char_length(btrim(coalesce(p_notes,'')))>1000
    or jsonb_array_length(coalesce(p_materials,'[]'::jsonb))=0 then
    raise exception 'Subcontract job and material details are required' using errcode='22023'; end if;
  insert into public.subcontract_jobs(organization_id,branch_id,job_number,subcontractor_id,product_id,variant_id,planned_quantity,status,expected_return_date,notes)
  values(p_organization_id,p_branch_id,upper(trim(p_job_number)),p_subcontractor_id,p_product_id,p_variant_id,p_planned_quantity,'draft',p_expected_return_date,nullif(trim(p_notes),''))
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

revoke all on function private.create_subcontract_job_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb,text) from public,anon,authenticated;
grant execute on function private.create_subcontract_job_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb,text) to authenticated;

create or replace function public.create_subcontract_job_with_variant(
  p_organization_id uuid,
  p_branch_id uuid,
  p_job_number text,
  p_subcontractor_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_planned_quantity numeric,
  p_expected_return_date date,
  p_materials jsonb,
  p_notes text default null
) returns uuid
language sql
set search_path to 'public','private','pg_temp'
as $function$
  select private.create_subcontract_job_with_variant_impl(
    p_organization_id,p_branch_id,p_job_number,p_subcontractor_id,
    p_product_id,p_variant_id,p_planned_quantity,p_expected_return_date,p_materials,p_notes
  );
$function$;

revoke all on function public.create_subcontract_job_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb,text)
  from public,anon;
grant execute on function public.create_subcontract_job_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb,text)
  to authenticated;

create or replace function private.create_subcontract_job_impl(
  p_organization_id uuid,p_branch_id uuid,p_job_number text,p_subcontractor_id uuid,p_product_id uuid,
  p_planned_quantity numeric,p_expected_return_date date,p_materials jsonb,
  p_notes text default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_party public.parties%rowtype;v_product public.products%rowtype;v_id uuid;v_line jsonb;v_material public.products%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not private.has_permission('subcontracting.manage',p_branch_id) then
    raise exception 'You do not have permission to create subcontract jobs' using errcode='42501'; end if;
  if not exists(select 1 from public.branches where id=p_branch_id and organization_id=p_organization_id) then
    raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
  select * into v_party from public.parties where id=p_subcontractor_id and organization_id=p_organization_id and is_active
    and party_kind in ('subcontractor','supplier','both');
  if not found then raise exception 'Subcontractor is invalid or inactive' using errcode='22023'; end if;
  select * into v_product from public.products where id=p_product_id and organization_id=p_organization_id and is_active and product_kind='finished_good';
  if not found then raise exception 'Subcontracted output must be an active finished good' using errcode='22023'; end if;
  if p_planned_quantity<=0 or nullif(trim(p_job_number),'') is null or jsonb_typeof(coalesce(p_materials,'[]'::jsonb))<>'array'
    or char_length(btrim(coalesce(p_notes,'')))>1000
    or jsonb_array_length(coalesce(p_materials,'[]'::jsonb))=0 then
    raise exception 'Subcontract job and material details are required' using errcode='22023'; end if;
  insert into public.subcontract_jobs(organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,status,expected_return_date,notes)
  values(p_organization_id,p_branch_id,upper(trim(p_job_number)),p_subcontractor_id,p_product_id,p_planned_quantity,'draft',p_expected_return_date,nullif(trim(p_notes),''))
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
end $$;

revoke all on function private.create_subcontract_job_impl(uuid,uuid,text,uuid,uuid,numeric,date,jsonb,text) from public,anon;
grant execute on function private.create_subcontract_job_impl(uuid,uuid,text,uuid,uuid,numeric,date,jsonb,text) to authenticated;

create or replace function public.create_subcontract_job(
  p_organization_id uuid,p_branch_id uuid,p_job_number text,p_subcontractor_id uuid,p_product_id uuid,
  p_planned_quantity numeric,p_expected_return_date date,p_materials jsonb,
  p_notes text default null
) returns uuid language sql set search_path to 'public','private','pg_temp'
as $function$
  select private.create_subcontract_job_impl(
    p_organization_id,p_branch_id,p_job_number,p_subcontractor_id,p_product_id,
    p_planned_quantity,p_expected_return_date,p_materials,p_notes
  );
$function$;
revoke all on function public.create_subcontract_job(uuid,uuid,text,uuid,uuid,numeric,date,jsonb,text) from public,anon;
grant execute on function public.create_subcontract_job(uuid,uuid,text,uuid,uuid,numeric,date,jsonb,text) to authenticated;
