-- Per-piece manufacturing cost on production orders and subcontract jobs.
--
-- Business need: the user enters a manufacturing cost per piece when creating
-- an in-house production order or a subcontract manufacturing order, and may
-- edit it while the order/job is still in progress (before any output receipt).
-- On receipt the committed piece cost is capitalized into WIP/accrual and
-- included in the full cost allocated across planned output.
--
-- Ownership:
--   * production_orders.manufacturing_unit_cost / subcontract_jobs.manufacturing_unit_cost
--     are the single source of truth for the committed per-piece cost.
--   * Receipt batches record their own accrual journal in
--     manufacturing_cost_journal_id (Dr 1310 / Cr 2210) for the received share,
--     kept separate from the stock-movement journal_id column owned by the
--     stock posting trigger.
--   * The cost is editable only before any receipt batch exists and never on a
--     cancelled order/job; every edit requires a reason and is audited.

alter table public.production_orders
  add column if not exists manufacturing_unit_cost numeric(20,4) not null default 0
  check (manufacturing_unit_cost >= 0);
alter table public.subcontract_jobs
  add column if not exists manufacturing_unit_cost numeric(20,4) not null default 0
  check (manufacturing_unit_cost >= 0);
alter table public.production_receipts
  add column if not exists manufacturing_cost_journal_id uuid references public.journals(id);
alter table public.subcontract_job_receipts
  add column if not exists manufacturing_cost_journal_id uuid references public.journals(id);

create index if not exists production_receipts_manufacturing_cost_journal_idx
  on public.production_receipts(manufacturing_cost_journal_id)
  where manufacturing_cost_journal_id is not null;
create index if not exists subcontract_job_receipts_manufacturing_cost_journal_idx
  on public.subcontract_job_receipts(manufacturing_cost_journal_id)
  where manufacturing_cost_journal_id is not null;

-- Creation RPCs: drop old signatures so the new optional
-- p_manufacturing_unit_cost parameter does not create ambiguous overloads.

drop function if exists public.create_production_order_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date,text);
drop function if exists public.create_production_order(uuid,uuid,text,uuid,uuid,numeric,date,date,text);
drop function if exists private.create_production_order_impl(uuid,uuid,text,uuid,uuid,numeric,date,date,text);
drop function if exists private.create_production_order_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date,text);
drop function if exists public.create_subcontract_job_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb,text);
drop function if exists public.create_subcontract_job(uuid,uuid,text,uuid,uuid,numeric,date,jsonb,text);
drop function if exists private.create_subcontract_job_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb,text);
drop function if exists private.create_subcontract_job_impl(uuid,uuid,text,uuid,uuid,numeric,date,jsonb,text);

create or replace function private.create_production_order_with_variant_impl(
  p_organization_id uuid,p_branch_id uuid,p_order_number text,p_product_id uuid,
  p_variant_id uuid,p_bom_id uuid,p_planned_quantity numeric,p_planned_start date,p_planned_end date,
  p_notes text default null,
  p_manufacturing_unit_cost numeric default 0
) returns uuid
language plpgsql security definer set search_path to 'public','private','pg_temp'
as $function$
declare v_product public.products%rowtype;v_bom public.boms%rowtype;v_id uuid;v_manufacturing_unit_cost numeric;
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
  if coalesce(p_manufacturing_unit_cost,0)<0 then
    raise exception 'Manufacturing unit cost cannot be negative' using errcode='23514';
  end if;
  v_manufacturing_unit_cost:=round(coalesce(p_manufacturing_unit_cost,0),4);
  if p_planned_quantity<=0 or nullif(trim(p_order_number),'') is null
     or char_length(btrim(coalesce(p_notes,'')))>1000
     or (p_planned_start is not null and p_planned_end is not null and p_planned_start>p_planned_end) then
    raise exception 'Production order details are invalid' using errcode='22023';
  end if;
  insert into public.production_orders(
    organization_id,branch_id,order_number,product_id,variant_id,bom_id,
    planned_quantity,status,planned_start,planned_end,notes,manufacturing_unit_cost
  ) values(
    p_organization_id,p_branch_id,upper(trim(p_order_number)),p_product_id,p_variant_id,p_bom_id,
    p_planned_quantity,'draft',p_planned_start,p_planned_end,nullif(trim(p_notes),''),v_manufacturing_unit_cost
  ) returning id into v_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(p_organization_id,p_branch_id,auth.uid(),'production_order.created','production_orders',v_id,
    jsonb_build_object('status','draft','planned_quantity',p_planned_quantity,'variant_id',p_variant_id,
      'manufacturing_unit_cost',v_manufacturing_unit_cost));
  return v_id;
end
$function$;

revoke all on function private.create_production_order_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date,text,numeric)
  from public,anon,authenticated;
grant execute on function private.create_production_order_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date,text,numeric)
  to authenticated;

create or replace function private.create_production_order_impl(
  p_organization_id uuid,p_branch_id uuid,p_order_number text,p_product_id uuid,
  p_bom_id uuid,p_planned_quantity numeric,p_planned_start date,p_planned_end date,
  p_notes text default null,
  p_manufacturing_unit_cost numeric default 0
) returns uuid
language sql security definer set search_path to 'public','private','pg_temp'
as $function$
  select private.create_production_order_with_variant_impl(
    p_organization_id,p_branch_id,p_order_number,p_product_id,null,p_bom_id,
    p_planned_quantity,p_planned_start,p_planned_end,p_notes,p_manufacturing_unit_cost
  );
$function$;

revoke all on function private.create_production_order_impl(uuid,uuid,text,uuid,uuid,numeric,date,date,text,numeric) from public,anon;
grant execute on function private.create_production_order_impl(uuid,uuid,text,uuid,uuid,numeric,date,date,text,numeric) to authenticated;

create or replace function public.create_production_order(
  p_organization_id uuid,p_branch_id uuid,p_order_number text,p_product_id uuid,p_bom_id uuid,
  p_planned_quantity numeric,p_planned_start date default null,p_planned_end date default null,
  p_notes text default null,
  p_manufacturing_unit_cost numeric default 0
) returns uuid language sql set search_path to 'public','private','pg_temp'
as $function$
  select private.create_production_order_impl(
    p_organization_id,p_branch_id,p_order_number,p_product_id,p_bom_id,
    p_planned_quantity,p_planned_start,p_planned_end,p_notes,p_manufacturing_unit_cost
  );
$function$;
revoke all on function public.create_production_order(uuid,uuid,text,uuid,uuid,numeric,date,date,text,numeric) from public,anon;
grant execute on function public.create_production_order(uuid,uuid,text,uuid,uuid,numeric,date,date,text,numeric) to authenticated;

create or replace function public.create_production_order_with_variant(
  p_organization_id uuid,p_branch_id uuid,p_order_number text,p_product_id uuid,
  p_variant_id uuid,p_bom_id uuid,p_planned_quantity numeric,p_planned_start date,p_planned_end date,
  p_notes text default null,
  p_manufacturing_unit_cost numeric default 0
) returns uuid
language sql set search_path to 'public','private','pg_temp'
as $function$
  select private.create_production_order_with_variant_impl(
    p_organization_id,p_branch_id,p_order_number,p_product_id,p_variant_id,p_bom_id,
    p_planned_quantity,p_planned_start,p_planned_end,p_notes,p_manufacturing_unit_cost
  );
$function$;
revoke all on function public.create_production_order_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date,text,numeric)
  from public,anon;
grant execute on function public.create_production_order_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date,text,numeric)
  to authenticated;

-- Subcontract job creation RPCs: same optional per-piece manufacturing cost.
create or replace function private.create_subcontract_job_with_variant_impl(
  p_organization_id uuid,p_branch_id uuid,p_job_number text,p_subcontractor_id uuid,p_product_id uuid,p_variant_id uuid,
  p_planned_quantity numeric,p_expected_return_date date,p_materials jsonb,
  p_notes text default null,
  p_manufacturing_unit_cost numeric default 0
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_party public.parties%rowtype;v_product public.products%rowtype;v_id uuid;v_line jsonb;v_material public.products%rowtype;
  v_material_variant_id uuid;v_unit text;v_factor numeric;v_base_quantity numeric;v_manufacturing_unit_cost numeric;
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
  if coalesce(p_manufacturing_unit_cost,0)<0 then
    raise exception 'Manufacturing unit cost cannot be negative' using errcode='23514'; end if;
  v_manufacturing_unit_cost:=round(coalesce(p_manufacturing_unit_cost,0),4);
  if p_planned_quantity<=0 or nullif(trim(p_job_number),'') is null or jsonb_typeof(coalesce(p_materials,'[]'::jsonb))<>'array'
    or char_length(btrim(coalesce(p_notes,'')))>1000
    or jsonb_array_length(coalesce(p_materials,'[]'::jsonb))=0 then
    raise exception 'Subcontract job and material details are required' using errcode='22023'; end if;
  insert into public.subcontract_jobs(organization_id,branch_id,job_number,subcontractor_id,product_id,variant_id,planned_quantity,status,expected_return_date,notes,manufacturing_unit_cost)
  values(p_organization_id,p_branch_id,upper(trim(p_job_number)),p_subcontractor_id,p_product_id,p_variant_id,p_planned_quantity,'draft',p_expected_return_date,nullif(trim(p_notes),''),v_manufacturing_unit_cost)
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
    jsonb_build_object('status','draft','planned_quantity',p_planned_quantity,'product_id',p_product_id,'variant_id',p_variant_id,
      'manufacturing_unit_cost',v_manufacturing_unit_cost));
  return v_id;
end $$;

revoke all on function private.create_subcontract_job_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb,text,numeric) from public,anon,authenticated;
grant execute on function private.create_subcontract_job_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb,text,numeric) to authenticated;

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
  p_notes text default null,
  p_manufacturing_unit_cost numeric default 0
) returns uuid
language sql
set search_path to 'public','private','pg_temp'
as $function$
  select private.create_subcontract_job_with_variant_impl(
    p_organization_id,p_branch_id,p_job_number,p_subcontractor_id,
    p_product_id,p_variant_id,p_planned_quantity,p_expected_return_date,p_materials,p_notes,p_manufacturing_unit_cost
  );
$function$;

revoke all on function public.create_subcontract_job_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb,text,numeric)
  from public,anon;
grant execute on function public.create_subcontract_job_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb,text,numeric)
  to authenticated;

create or replace function private.create_subcontract_job_impl(
  p_organization_id uuid,p_branch_id uuid,p_job_number text,p_subcontractor_id uuid,p_product_id uuid,
  p_planned_quantity numeric,p_expected_return_date date,p_materials jsonb,
  p_notes text default null,
  p_manufacturing_unit_cost numeric default 0
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_party public.parties%rowtype;v_product public.products%rowtype;v_id uuid;v_line jsonb;v_material public.products%rowtype;
  v_manufacturing_unit_cost numeric;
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
  if coalesce(p_manufacturing_unit_cost,0)<0 then
    raise exception 'Manufacturing unit cost cannot be negative' using errcode='23514'; end if;
  v_manufacturing_unit_cost:=round(coalesce(p_manufacturing_unit_cost,0),4);
  if p_planned_quantity<=0 or nullif(trim(p_job_number),'') is null or jsonb_typeof(coalesce(p_materials,'[]'::jsonb))<>'array'
    or char_length(btrim(coalesce(p_notes,'')))>1000
    or jsonb_array_length(coalesce(p_materials,'[]'::jsonb))=0 then
    raise exception 'Subcontract job and material details are required' using errcode='22023'; end if;
  insert into public.subcontract_jobs(organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,status,expected_return_date,notes,manufacturing_unit_cost)
  values(p_organization_id,p_branch_id,upper(trim(p_job_number)),p_subcontractor_id,p_product_id,p_planned_quantity,'draft',p_expected_return_date,nullif(trim(p_notes),''),v_manufacturing_unit_cost)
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
    jsonb_build_object('status','draft','planned_quantity',p_planned_quantity,
      'manufacturing_unit_cost',v_manufacturing_unit_cost));
  return v_id;
end $$;

revoke all on function private.create_subcontract_job_impl(uuid,uuid,text,uuid,uuid,numeric,date,jsonb,text,numeric) from public,anon;
grant execute on function private.create_subcontract_job_impl(uuid,uuid,text,uuid,uuid,numeric,date,jsonb,text,numeric) to authenticated;

create or replace function public.create_subcontract_job(
  p_organization_id uuid,p_branch_id uuid,p_job_number text,p_subcontractor_id uuid,p_product_id uuid,
  p_planned_quantity numeric,p_expected_return_date date,p_materials jsonb,
  p_notes text default null,
  p_manufacturing_unit_cost numeric default 0
) returns uuid language sql set search_path to 'public','private','pg_temp'
as $function$
  select private.create_subcontract_job_impl(
    p_organization_id,p_branch_id,p_job_number,p_subcontractor_id,p_product_id,
    p_planned_quantity,p_expected_return_date,p_materials,p_notes,p_manufacturing_unit_cost
  );
$function$;
revoke all on function public.create_subcontract_job(uuid,uuid,text,uuid,uuid,numeric,date,jsonb,text,numeric) from public,anon;
grant execute on function public.create_subcontract_job(uuid,uuid,text,uuid,uuid,numeric,date,jsonb,text,numeric) to authenticated;

-- Protected edits of the per-piece manufacturing cost before any receipt.
create or replace function private.edit_production_order_unit_cost_impl(
  p_order_id uuid, p_manufacturing_unit_cost numeric, p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_order public.production_orders%rowtype;
  v_new_cost numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the manufacturing unit cost is required' using errcode = '22023';
  end if;
  select * into v_order from public.production_orders where id = p_order_id for update;
  if not found then raise exception 'Production order not found' using errcode = 'P0002'; end if;
  if not private.has_permission('production.manage', v_order.branch_id) then
    raise exception 'Production management permission required' using errcode = '42501';
  end if;
  if v_order.status = 'cancelled' then
    raise exception 'A cancelled production order cannot be edited' using errcode = '22023';
  end if;
  if exists(select 1 from public.production_receipts where production_order_id = p_order_id) then
    raise exception 'Manufacturing unit cost cannot be edited after output receipt has started' using errcode = '22023';
  end if;
  if p_manufacturing_unit_cost is null or p_manufacturing_unit_cost < 0 then
    raise exception 'Manufacturing unit cost cannot be negative' using errcode = '23514';
  end if;
  v_new_cost := round(p_manufacturing_unit_cost, 4);
  update public.production_orders
     set manufacturing_unit_cost = v_new_cost
   where id = p_order_id;
  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_order.organization_id, v_order.branch_id, auth.uid(),
    'production_order.unit_cost_edited', 'production_orders', p_order_id,
    jsonb_build_object('manufacturing_unit_cost', v_order.manufacturing_unit_cost),
    jsonb_build_object('manufacturing_unit_cost', v_new_cost, 'reason', trim(p_reason)));
end;
$function$;

create or replace function public.edit_production_order_unit_cost(
  p_order_id uuid, p_manufacturing_unit_cost numeric, p_reason text
) returns void
language sql security invoker set search_path = ''
as $function$ select private.edit_production_order_unit_cost_impl($1, $2, $3); $function$;

revoke all on function private.edit_production_order_unit_cost_impl(uuid,numeric,text) from public, anon;
grant execute on function private.edit_production_order_unit_cost_impl(uuid,numeric,text) to authenticated, service_role;
revoke all on function public.edit_production_order_unit_cost(uuid,numeric,text) from public, anon;
grant execute on function public.edit_production_order_unit_cost(uuid,numeric,text) to authenticated, service_role;

create or replace function private.edit_subcontract_job_unit_cost_impl(
  p_job_id uuid, p_manufacturing_unit_cost numeric, p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_job public.subcontract_jobs%rowtype;
  v_new_cost numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the manufacturing unit cost is required' using errcode = '22023';
  end if;
  select * into v_job from public.subcontract_jobs where id = p_job_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode = 'P0002'; end if;
  if not private.has_permission('subcontracting.manage', v_job.branch_id) then
    raise exception 'Subcontracting management permission required' using errcode = '42501';
  end if;
  if v_job.status = 'cancelled' then
    raise exception 'A cancelled subcontract job cannot be edited' using errcode = '22023';
  end if;
  if exists(select 1 from public.subcontract_job_receipts where subcontract_job_id = p_job_id) then
    raise exception 'Manufacturing unit cost cannot be edited after output receipt has started' using errcode = '22023';
  end if;
  if p_manufacturing_unit_cost is null or p_manufacturing_unit_cost < 0 then
    raise exception 'Manufacturing unit cost cannot be negative' using errcode = '23514';
  end if;
  v_new_cost := round(p_manufacturing_unit_cost, 4);
  update public.subcontract_jobs
     set manufacturing_unit_cost = v_new_cost
   where id = p_job_id;
  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_job.organization_id, v_job.branch_id, auth.uid(),
    'subcontract_job.unit_cost_edited', 'subcontract_jobs', p_job_id,
    jsonb_build_object('manufacturing_unit_cost', v_job.manufacturing_unit_cost),
    jsonb_build_object('manufacturing_unit_cost', v_new_cost, 'reason', trim(p_reason)));
end;
$function$;

create or replace function public.edit_subcontract_job_unit_cost(
  p_job_id uuid, p_manufacturing_unit_cost numeric, p_reason text
) returns void
language sql security invoker set search_path = ''
as $function$ select private.edit_subcontract_job_unit_cost_impl($1, $2, $3); $function$;

revoke all on function private.edit_subcontract_job_unit_cost_impl(uuid,numeric,text) from public, anon;
grant execute on function private.edit_subcontract_job_unit_cost_impl(uuid,numeric,text) to authenticated, service_role;
revoke all on function public.edit_subcontract_job_unit_cost(uuid,numeric,text) from public, anon;
grant execute on function public.edit_subcontract_job_unit_cost(uuid,numeric,text) to authenticated, service_role;

-- Receipt RPCs: include planned_quantity * manufacturing_unit_cost in the full
-- product cost and accrue the received share (Dr 1310 / Cr 2210).
create or replace function private.receive_production_output_impl(
 p_order_id uuid,p_warehouse_id uuid,p_received_quantity numeric,p_accepted_quantity numeric,
 p_rejected_quantity numeric,p_receipt_date date,p_notes text
) returns uuid
language plpgsql
security definer
set search_path to 'public','private','pg_temp'
as $function$
declare
 v_order public.production_orders%rowtype;
 v_total_cost numeric;
 v_unit_cost numeric;
 v_receipt_id uuid;
 v_movement_id uuid;
 v_scrap_journal_id uuid;
 v_mfg_cost_amount numeric:=0;
 v_mfg_cost_journal_id uuid;
 v_received_before numeric;
 v_accepted_before numeric;
 v_rejected_before numeric;
 v_received_after numeric;
 v_accepted_after numeric;
 v_rejected_after numeric;
 v_remaining numeric;
 v_scrap_cost numeric;
 v_receipt_date date;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;

 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id)
   or not private.has_permission('inventory.move',v_order.branch_id) then
  raise exception 'You do not have permission to receive production output' using errcode='42501';
 end if;
 if v_order.status<>'ready_to_receive' then
  raise exception 'All planned materials must be fully issued before output receipt' using errcode='22023';
 end if;
 if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_order.branch_id and is_active) then
  raise exception 'Finished goods warehouse is invalid' using errcode='22023';
 end if;

 select coalesce(sum(received_quantity),0),coalesce(sum(accepted_quantity),0),coalesce(sum(rejected_quantity),0)
 into v_received_before,v_accepted_before,v_rejected_before
 from public.production_receipts where production_order_id=p_order_id;
 v_remaining:=v_order.planned_quantity-v_received_before;

 if p_received_quantity is null or p_received_quantity<=0 or p_received_quantity>v_remaining
   or p_accepted_quantity is null or p_accepted_quantity<0
   or p_rejected_quantity is null or p_rejected_quantity<0
   or p_accepted_quantity+p_rejected_quantity<>p_received_quantity then
  raise exception 'Receipt batch must be positive, reconcile accepted/rejected quantities, and not exceed remaining planned output (remaining %)',
    v_remaining using errcode='23514';
 end if;

 -- Full-issue costing: everything issued (net of legacy returns) is consumed.
 select coalesce(sum((issued_quantity-returned_quantity)*unit_cost),0)
 into v_total_cost
 from public.production_order_materials where production_order_id=p_order_id;
 select v_total_cost+coalesce(sum(amount*exchange_rate),0)
 into v_total_cost from public.production_cost_entries where production_order_id=p_order_id;

  -- Added (ACC-H08): rework materials consumed on this order are part of
  -- product cost (already capitalized in 1310 at issue).
  select v_total_cost+coalesce(sum(t.quantity*t.unit_cost),0)
  into v_total_cost
  from public.quality_rework_material_transactions t
  join public.production_rework_orders rw on rw.id=t.rework_order_id
  where rw.source_type='production_order' and rw.source_id=p_order_id and t.movement_type='consumed';

 -- Committed per-piece manufacturing cost across the planned output.
 v_total_cost:=v_total_cost+round(coalesce(v_order.planned_quantity,0)*coalesce(v_order.manufacturing_unit_cost,0),4);

 -- Allocate the full order cost across planned units. Rejected units are expensed
 -- separately so partial batches never capitalize the full order cost twice.
 v_unit_cost:=case when v_order.planned_quantity>0
   then round(v_total_cost/v_order.planned_quantity,6) else 0 end;
 v_receipt_date:=coalesce(p_receipt_date,current_date);

 insert into public.production_receipts(
  production_order_id,product_id,variant_id,warehouse_id,receipt_date,
  received_quantity,accepted_quantity,rejected_quantity,created_by,notes,unit_cost
 ) values(
  p_order_id,v_order.product_id,v_order.variant_id,p_warehouse_id,v_receipt_date,
  p_received_quantity,p_accepted_quantity,p_rejected_quantity,auth.uid(),p_notes,v_unit_cost
 ) returning id into v_receipt_id;

 if p_accepted_quantity>0 then
  insert into public.stock_movements(
   organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
   quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,
   production_order_id,production_receipt_id
  )
  select v_order.organization_id,v_order.branch_id,p_warehouse_id,v_order.product_id,v_order.variant_id,
   v_receipt_date::timestamptz,'production_receipt',p_accepted_quantity,0,v_unit_cost,auth.uid(),
   p_accepted_quantity,p.base_unit,1,p_order_id,v_receipt_id
  from public.products p where p.id=v_order.product_id
  returning id into v_movement_id;

  update public.production_receipts set stock_movement_id=v_movement_id where id=v_receipt_id;
 end if;

 if p_rejected_quantity>0 then
  v_scrap_cost:=round(p_rejected_quantity*v_unit_cost,4);
  if v_scrap_cost>0 then
   v_scrap_journal_id:=private.create_manufacturing_journal(
    v_order.organization_id,v_order.branch_id,v_receipt_date,
    'Rejected production output / '||v_order.order_number,
    '7300','1310',v_scrap_cost
   );
   update public.production_receipts set scrap_journal_id=v_scrap_journal_id where id=v_receipt_id;
  end if;
 end if;

 v_mfg_cost_amount:=round(coalesce(p_received_quantity,0)*coalesce(v_order.manufacturing_unit_cost,0),4);
 if v_mfg_cost_amount>0 then
  v_mfg_cost_journal_id:=private.create_manufacturing_journal(
   v_order.organization_id,v_order.branch_id,v_receipt_date,
   'Manufacturing piece cost accrual / '||v_order.order_number,
   '1310','2210',v_mfg_cost_amount
  );
  update public.production_receipts set manufacturing_cost_journal_id=v_mfg_cost_journal_id where id=v_receipt_id;
 end if;

 v_received_after:=v_received_before+p_received_quantity;
 v_accepted_after:=v_accepted_before+p_accepted_quantity;
 v_rejected_after:=v_rejected_before+p_rejected_quantity;

 update public.production_orders
 set produced_quantity=v_accepted_after,
     rejected_quantity=v_rejected_after,
     status=case when v_received_after=v_order.planned_quantity then 'completed' else 'ready_to_receive' end
 where id=p_order_id;

 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),
  case when v_received_after=v_order.planned_quantity then 'production_order.completed' else 'production_order.partial_receipt' end,
  'production_orders',p_order_id,
  jsonb_build_object('received_quantity',v_received_before,'accepted_quantity',v_accepted_before,'rejected_quantity',v_rejected_before),
  jsonb_build_object('receipt_id',v_receipt_id,'batch_received',p_received_quantity,'batch_accepted',p_accepted_quantity,
   'batch_rejected',p_rejected_quantity,'cumulative_received',v_received_after,'cumulative_accepted',v_accepted_after,
   'cumulative_rejected',v_rejected_after,'unit_cost',v_unit_cost,'scrap_journal_id',v_scrap_journal_id,
   'manufacturing_unit_cost',coalesce(v_order.manufacturing_unit_cost,0),
   'manufacturing_cost_amount',v_mfg_cost_amount,'manufacturing_cost_journal_id',v_mfg_cost_journal_id)
 );
 return v_receipt_id;
end
$function$;

create or replace function private.receive_subcontract_output_impl(
  p_job_id uuid,
  p_warehouse_id uuid,
  p_received_quantity numeric,
  p_accepted_quantity numeric,
  p_rejected_quantity numeric,
  p_receipt_date date,
  p_notes text
) returns uuid
language plpgsql
security definer
set search_path to 'public','private','pg_temp'
as $function$
declare
  v_job public.subcontract_jobs%rowtype;
  v_total_cost numeric:=0;
  v_unit_cost numeric:=0;
  v_receipt_id uuid;
  v_movement_id uuid;
  v_waste_journal_id uuid;
  v_mfg_cost_amount numeric:=0;
  v_mfg_cost_journal_id uuid;
  v_already_received numeric:=0;
  v_already_accepted numeric:=0;
  v_already_rejected numeric:=0;
  v_total_received numeric:=0;
  v_total_accepted numeric:=0;
  v_total_rejected numeric:=0;
  v_final_status text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  select * into v_job
  from public.subcontract_jobs
  where id=p_job_id
  for update;

  if not found then
    raise exception 'Subcontract job not found' using errcode='P0002';
  end if;

  if not private.has_permission('subcontracting.manage',v_job.branch_id)
     or not private.has_permission('inventory.move',v_job.branch_id) then
    raise exception 'You do not have permission to receive subcontract output' using errcode='42501';
  end if;

  if v_job.status<>'ready_to_receive' then
    raise exception 'All planned materials must be fully dispatched before receipt' using errcode='22023';
  end if;

  if exists(
    select 1 from public.production_operations
    where subcontract_job_id=p_job_id
      and operation_type='external'
      and status<>'completed'
  ) then
    raise exception 'Complete all external operation stages before receiving final subcontract output' using errcode='22023';
  end if;

  if not exists(
    select 1 from public.warehouses
    where id=p_warehouse_id and branch_id=v_job.branch_id and is_active
  ) then
    raise exception 'Finished goods warehouse is invalid' using errcode='22023';
  end if;

  if p_received_quantity is null or p_received_quantity<=0
     or p_accepted_quantity is null or p_rejected_quantity is null
     or p_accepted_quantity<0 or p_rejected_quantity<0
     or p_accepted_quantity+p_rejected_quantity<>p_received_quantity then
    raise exception 'Receipt batch must reconcile its positive received quantity into accepted and rejected quantities' using errcode='23514';
  end if;

  select
    coalesce(sum(received_quantity),0),
    coalesce(sum(accepted_quantity),0),
    coalesce(sum(rejected_quantity),0)
  into v_already_received,v_already_accepted,v_already_rejected
  from public.subcontract_job_receipts
  where subcontract_job_id=p_job_id;

  if v_already_received+p_received_quantity>v_job.planned_quantity then
    raise exception 'Receipt batch exceeds the remaining planned subcontract quantity (remaining %, requested %)',
      v_job.planned_quantity-v_already_received,p_received_quantity using errcode='23514';
  end if;

  -- Full-dispatch costing: everything dispatched (net of legacy returns) is consumed.
  select coalesce(sum((sent_quantity-returned_quantity)*unit_cost),0)
  into v_total_cost
  from public.subcontract_job_materials
  where subcontract_job_id=p_job_id;

  select v_total_cost+coalesce(sum(amount*exchange_rate),0)
  into v_total_cost
  from public.subcontract_job_costs
  where subcontract_job_id=p_job_id;

  -- Added (ACC-H08): rework materials consumed on this job are part of
  -- product cost (already capitalized in 1310 at issue).
  select v_total_cost+coalesce(sum(t.quantity*t.unit_cost),0)
  into v_total_cost
  from public.quality_rework_material_transactions t
  join public.production_rework_orders rw on rw.id=t.rework_order_id
  where rw.source_type='subcontract_job' and rw.source_id=p_job_id and t.movement_type='consumed';

  -- Committed per-piece manufacturing cost across the planned output.
  v_total_cost:=v_total_cost+round(coalesce(v_job.planned_quantity,0)*coalesce(v_job.manufacturing_unit_cost,0),4);

  -- Allocate the complete subcontract cost across the planned physical output.
  -- Accepted output becomes inventory; rejected output is expensed as manufacturing waste.
  v_unit_cost:=round(v_total_cost/v_job.planned_quantity,4);

  insert into public.subcontract_job_receipts(
    subcontract_job_id,product_id,warehouse_id,receipt_date,
    received_quantity,accepted_quantity,rejected_quantity,unit_cost,notes,received_by
  ) values(
    p_job_id,v_job.product_id,p_warehouse_id,coalesce(p_receipt_date,current_date),
    p_received_quantity,p_accepted_quantity,p_rejected_quantity,v_unit_cost,p_notes,auth.uid()
  ) returning id into v_receipt_id;

  if p_accepted_quantity>0 then
    insert into public.stock_movements(
      organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,
      conversion_to_base,subcontract_job_id,subcontract_job_receipt_id
    )
    select
      v_job.organization_id,v_job.branch_id,p_warehouse_id,v_job.product_id,
      coalesce(p_receipt_date,current_date)::timestamptz,'subcontract_receipt',
      p_accepted_quantity,0,v_unit_cost,auth.uid(),p_accepted_quantity,p.base_unit,
      1,p_job_id,v_receipt_id
    from public.products p
    where p.id=v_job.product_id
    returning id into v_movement_id;

    update public.subcontract_job_receipts
    set stock_movement_id=v_movement_id
    where id=v_receipt_id;
  end if;

  if p_rejected_quantity>0 and v_unit_cost>0 then
    v_waste_journal_id:=private.create_manufacturing_journal(
      v_job.organization_id,v_job.branch_id,coalesce(p_receipt_date,current_date),
      'Subcontract rejected output / '||v_job.job_number,
      '7300','1310',round(p_rejected_quantity*v_unit_cost,4)
    );
    update public.subcontract_job_receipts
    set waste_journal_id=v_waste_journal_id
    where id=v_receipt_id;
  end if;

  v_mfg_cost_amount:=round(coalesce(p_received_quantity,0)*coalesce(v_job.manufacturing_unit_cost,0),4);
  if v_mfg_cost_amount>0 then
    v_mfg_cost_journal_id:=private.create_manufacturing_journal(
      v_job.organization_id,v_job.branch_id,coalesce(p_receipt_date,current_date),
      'Subcontract piece cost accrual / '||v_job.job_number,
      '1310','2210',v_mfg_cost_amount
    );
    update public.subcontract_job_receipts
    set manufacturing_cost_journal_id=v_mfg_cost_journal_id
    where id=v_receipt_id;
  end if;

  v_total_received:=v_already_received+p_received_quantity;
  v_total_accepted:=v_already_accepted+p_accepted_quantity;
  v_total_rejected:=v_already_rejected+p_rejected_quantity;
  v_final_status:=case when v_total_received>=v_job.planned_quantity then 'completed' else 'ready_to_receive' end;

  update public.subcontract_jobs
  set received_quantity=v_total_accepted,
      status=v_final_status
  where id=p_job_id;

  insert into public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data
  ) values(
    v_job.organization_id,v_job.branch_id,auth.uid(),
    case when v_final_status='completed' then 'subcontract_job.completed' else 'subcontract_job.output_received_partial' end,
    'subcontract_jobs',p_job_id,
    jsonb_build_object(
      'status','ready_to_receive',
      'received_quantity',v_already_received,
      'accepted_quantity',v_already_accepted,
      'rejected_quantity',v_already_rejected
    ),
    jsonb_build_object(
      'status',v_final_status,
      'receipt_id',v_receipt_id,
      'received_quantity',v_total_received,
      'accepted_quantity',v_total_accepted,
      'rejected_quantity',v_total_rejected,
      'unit_cost',v_unit_cost,
      'stock_movement_id',v_movement_id,
      'waste_journal_id',v_waste_journal_id,
      'manufacturing_unit_cost',coalesce(v_job.manufacturing_unit_cost,0),
      'manufacturing_cost_amount',v_mfg_cost_amount,
      'manufacturing_cost_journal_id',v_mfg_cost_journal_id
    )
  );

  return v_receipt_id;
end
$function$;

-- Subcontracting aggregate report: include committed piece cost in cost_base.
create or replace function public.report_subcontracting_rows(
  p_branch_id uuid,
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table(
  id uuid,
  job_number text,
  contractor_id uuid,
  contractor_name_ar text,
  contractor_name_en text,
  product_name_ar text,
  product_name_en text,
  planned_quantity numeric,
  received_sum numeric,
  accepted_sum numeric,
  rejected_sum numeric,
  cost_base numeric,
  status text
)
language plpgsql stable security invoker set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null then raise exception 'A valid branch is required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','subcontracting.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  with receipt_sums as (
    select sub.subcontract_job_id, sum(sub.received_quantity) as received_sum,
           sum(sub.accepted_quantity) as accepted_sum, sum(sub.rejected_quantity) as rejected_sum
    from public.subcontract_job_receipts sub
    group by sub.subcontract_job_id
  ),
  cost_sums as (
    select c.subcontract_job_id, sum(c.amount * c.exchange_rate) as cost_sum
    from public.subcontract_job_costs c
    group by c.subcontract_job_id
  )
  select j.id, j.job_number::text, j.subcontractor_id, pa.name_ar, pa.name_en,
         p.name_ar, p.name_en, j.planned_quantity,
         coalesce(rs.received_sum, 0), coalesce(rs.accepted_sum, 0), coalesce(rs.rejected_sum, 0),
         coalesce(j.labor_cost, 0) + coalesce(cs.cost_sum, 0)
           + coalesce(j.planned_quantity * j.manufacturing_unit_cost, 0),
         j.status::text
  from public.subcontract_jobs j
  left join public.parties pa on pa.id = j.subcontractor_id
  left join public.products p on p.id = j.product_id
  left join receipt_sums rs on rs.subcontract_job_id = j.id
  left join cost_sums cs on cs.subcontract_job_id = j.id
  where j.branch_id = p_branch_id
    and j.status not in ('draft','cancelled')
    and (p_from is null or j.created_at >= p_from)
    and (p_to is null or j.created_at <= p_to)
  order by j.created_at desc, j.id asc;
end;
$function$;
