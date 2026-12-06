-- Manufacturing unit conversion: capture the BOM / subcontract entry unit,
-- while keeping every production, stock, and costing quantity in product base units.
alter table public.bom_lines
  add column if not exists source_unit_code text references public.units_of_measure(code),
  add column if not exists conversion_to_base numeric(20,8) not null default 1;
alter table public.production_order_materials
  add column if not exists source_unit_code text references public.units_of_measure(code),
  add column if not exists conversion_to_base numeric(20,8) not null default 1;
alter table public.subcontract_job_materials
  add column if not exists source_unit_code text references public.units_of_measure(code),
  add column if not exists conversion_to_base numeric(20,8) not null default 1;

update public.bom_lines bl set source_unit_code=p.base_unit,conversion_to_base=1
from public.boms b join public.products p on p.id=b.product_id
where bl.bom_id=b.id and bl.source_unit_code is null;
update public.production_order_materials m set source_unit_code=m.unit_code,conversion_to_base=1
where m.source_unit_code is null;
update public.subcontract_job_materials m set source_unit_code=m.unit_code,conversion_to_base=1
where m.source_unit_code is null;

do $$
begin
  if not exists(select 1 from pg_constraint where conname='bom_lines_conversion_to_base_positive') then
    alter table public.bom_lines add constraint bom_lines_conversion_to_base_positive check(conversion_to_base>0);
  end if;
  if not exists(select 1 from pg_constraint where conname='production_order_materials_conversion_to_base_positive') then
    alter table public.production_order_materials add constraint production_order_materials_conversion_to_base_positive check(conversion_to_base>0);
  end if;
  if not exists(select 1 from pg_constraint where conname='subcontract_job_materials_conversion_to_base_positive') then
    alter table public.subcontract_job_materials add constraint subcontract_job_materials_conversion_to_base_positive check(conversion_to_base>0);
  end if;
end $$;

create or replace function private.create_bom_impl(p_product_id uuid,p_output_quantity numeric,p_lines jsonb)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_product public.products%rowtype; v_bom_id uuid; v_line jsonb; v_material public.products%rowtype; v_version integer;
 v_unit text;v_factor numeric;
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
  v_unit:=coalesce(nullif(v_line->>'unit_code',''),v_material.base_unit);
  if v_unit=v_material.base_unit then v_factor:=1;
  else select pu.conversion_to_base into v_factor from public.product_units pu where pu.product_id=v_material.id and pu.unit_code=v_unit;
    if not found or v_factor<=0 then raise exception 'Selected BOM unit is not configured for this material' using errcode='22023'; end if;
  end if;
  insert into public.bom_lines(bom_id,material_product_id,quantity,expected_waste_percent,source_unit_code,conversion_to_base)
  values(v_bom_id,v_material.id,(v_line->>'quantity')::numeric,coalesce((v_line->>'expected_waste_percent')::numeric,0),v_unit,v_factor);
 end loop;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_product.organization_id,auth.uid(),'bom.created','boms',v_bom_id,jsonb_build_object('product_id',p_product_id,'version',v_version));
 return v_bom_id;
end $$;

create or replace function private.create_bom_with_variant_impl(p_product_id uuid,p_variant_id uuid,p_output_quantity numeric,p_lines jsonb)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare
 v_product public.products%rowtype;v_bom_id uuid;v_line jsonb;v_material public.products%rowtype;
 v_material_variant_id uuid;v_version integer;v_quantity numeric;v_waste numeric;v_unit text;v_factor numeric;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_product from public.products where id=p_product_id and is_active;
 if not found then raise exception 'Finished product not found or inactive' using errcode='P0002'; end if;
 if not private.has_org_permission(array['production.manage'],v_product.organization_id) then
  raise exception 'You do not have permission to manage this bill of materials' using errcode='42501'; end if;
 if v_product.product_kind<>'finished_good' then raise exception 'BOM output must be a finished good' using errcode='22023'; end if;
 if p_variant_id is not null and not exists(select 1 from public.product_variants where id=p_variant_id and product_id=p_product_id) then
  raise exception 'BOM output variant does not belong to the finished product' using errcode='22023'; end if;
 if p_output_quantity<=0 or jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then
  raise exception 'BOM output quantity and material lines are required' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_product_id::text||':'||coalesce(p_variant_id::text,'base')||':bom',0));
 select coalesce(max(version),0)+1 into v_version from public.boms where product_id=p_product_id and variant_id is not distinct from p_variant_id;
 update public.boms set is_active=false where product_id=p_product_id and variant_id is not distinct from p_variant_id and is_active;
 insert into public.boms(product_id,variant_id,version,output_quantity,is_active) values(p_product_id,p_variant_id,v_version,p_output_quantity,true) returning id into v_bom_id;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  select * into v_material from public.products where id=(v_line->>'material_product_id')::uuid and organization_id=v_product.organization_id and is_active;
  if not found then raise exception 'BOM material is invalid or belongs to another organization' using errcode='22023'; end if;
  if v_material.id=p_product_id then raise exception 'A product cannot consume itself in its BOM' using errcode='22023'; end if;
  v_quantity:=coalesce((v_line->>'quantity')::numeric,0);v_waste:=coalesce((v_line->>'expected_waste_percent')::numeric,0);
  if v_quantity<=0 or v_waste<0 or v_waste>100 then raise exception 'BOM material quantity or expected waste is invalid' using errcode='22023'; end if;
  v_material_variant_id:=nullif(v_line->>'variant_id','')::uuid;
  if v_material_variant_id is not null and not exists(select 1 from public.product_variants where id=v_material_variant_id and product_id=v_material.id) then
   raise exception 'BOM material variant does not belong to its material product' using errcode='22023'; end if;
  v_unit:=coalesce(nullif(v_line->>'unit_code',''),v_material.base_unit);
  if v_unit=v_material.base_unit then v_factor:=1;
  else select pu.conversion_to_base into v_factor from public.product_units pu where pu.product_id=v_material.id and pu.unit_code=v_unit;
   if not found or v_factor<=0 then raise exception 'Selected BOM unit is not configured for this material' using errcode='22023'; end if;
  end if;
  insert into public.bom_lines(bom_id,material_product_id,variant_id,quantity,expected_waste_percent,source_unit_code,conversion_to_base)
  values(v_bom_id,v_material.id,v_material_variant_id,v_quantity,v_waste,v_unit,v_factor);
 end loop;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_product.organization_id,auth.uid(),'bom.created','boms',v_bom_id,jsonb_build_object('product_id',p_product_id,'variant_id',p_variant_id,'version',v_version));
 return v_bom_id;
end $$;

create or replace function private.release_production_order_impl(p_order_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_order public.production_orders%rowtype;v_bom public.boms%rowtype;v_line record;v_unit text;v_source_unit text;v_factor numeric;v_required numeric;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id) then raise exception 'You do not have permission to release production orders' using errcode='42501'; end if;
 if v_order.status<>'draft' then raise exception 'Only draft production orders can be released' using errcode='22023'; end if;
 select * into v_bom from public.boms where id=v_order.bom_id and product_id=v_order.product_id and variant_id is not distinct from v_order.variant_id and is_active;
 if not found then raise exception 'Active BOM for this product variant is missing' using errcode='23514'; end if;
 for v_line in select * from public.bom_lines where bom_id=v_bom.id loop
  select base_unit into v_unit from public.products where id=v_line.material_product_id and organization_id=v_order.organization_id and is_active;
  if not found then raise exception 'A BOM material is inactive or outside the organization' using errcode='23514'; end if;
  v_source_unit:=coalesce(v_line.source_unit_code,v_unit);v_factor:=coalesce(v_line.conversion_to_base,1);
  if v_factor<=0 then raise exception 'BOM unit conversion must be positive' using errcode='23514'; end if;
  v_required:=round((v_order.planned_quantity/v_bom.output_quantity)*v_line.quantity*v_factor*(1+v_line.expected_waste_percent/100),6);
  insert into public.production_order_materials(production_order_id,material_product_id,variant_id,unit_code,planned_quantity,source_unit_code,conversion_to_base)
  values(p_order_id,v_line.material_product_id,v_line.variant_id,v_unit,v_required,v_source_unit,v_factor);
 end loop;
 update public.production_orders set status='released' where id=p_order_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),'production_order.released','production_orders',p_order_id,
  jsonb_build_object('status','draft'),jsonb_build_object('status','released','variant_id',v_order.variant_id));
end $$;

create or replace function private.create_subcontract_job_with_variant_impl(
 p_organization_id uuid,p_branch_id uuid,p_job_number text,p_subcontractor_id uuid,p_product_id uuid,p_variant_id uuid,
 p_planned_quantity numeric,p_expected_return_date date,p_materials jsonb
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare
 v_party public.parties%rowtype;v_product public.products%rowtype;v_id uuid;v_line jsonb;v_material public.products%rowtype;
 v_material_variant_id uuid;v_unit text;v_factor numeric;v_base_quantity numeric;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('subcontracting.manage',p_branch_id) then raise exception 'You do not have permission to create subcontract jobs' using errcode='42501'; end if;
 if not exists(select 1 from public.branches where id=p_branch_id and organization_id=p_organization_id) then
  raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
 select * into v_party from public.parties where id=p_subcontractor_id and organization_id=p_organization_id and is_active
  and party_kind in ('subcontractor','supplier','both');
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
