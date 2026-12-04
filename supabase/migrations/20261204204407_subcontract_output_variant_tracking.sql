-- Track finished-product variants through subcontract jobs, external-stage custody,
-- final receipts, and stock movements. Material variants were already supported.

alter table public.subcontract_jobs
  add column if not exists variant_id uuid references public.product_variants(id) on delete restrict;

create index if not exists subcontract_jobs_variant_idx
  on public.subcontract_jobs(variant_id) where variant_id is not null;

alter table public.subcontract_operation_custody_transactions
  add column if not exists variant_id uuid references public.product_variants(id) on delete restrict;

create index if not exists subcontract_operation_custody_variant_idx
  on public.subcontract_operation_custody_transactions(variant_id) where variant_id is not null;

create or replace function private.validate_subcontract_job_variant()
returns trigger
language plpgsql
set search_path to 'public','private','pg_temp'
as $function$
begin
  if new.variant_id is not null and not exists(
    select 1 from public.product_variants
    where id=new.variant_id and product_id=new.product_id
  ) then
    raise exception 'Selected output variant does not belong to the subcontract job product'
      using errcode='23514';
  end if;
  return new;
end
$function$;

drop trigger if exists subcontract_jobs_validate_variant on public.subcontract_jobs;
create trigger subcontract_jobs_validate_variant
before insert or update of product_id,variant_id on public.subcontract_jobs
for each row execute function private.validate_subcontract_job_variant();

create or replace function private.sync_subcontract_receipt_variant()
returns trigger
language plpgsql
set search_path to 'public','private','pg_temp'
as $function$
declare v_variant_id uuid;
begin
  select variant_id into v_variant_id
  from public.subcontract_jobs
  where id=new.subcontract_job_id;
  if new.variant_id is not null and new.variant_id is distinct from v_variant_id then
    raise exception 'Receipt variant must match its subcontract job output variant'
      using errcode='23514';
  end if;
  new.variant_id:=v_variant_id;
  return new;
end
$function$;

drop trigger if exists subcontract_job_receipts_sync_variant on public.subcontract_job_receipts;
create trigger subcontract_job_receipts_sync_variant
before insert or update of subcontract_job_id,variant_id on public.subcontract_job_receipts
for each row execute function private.sync_subcontract_receipt_variant();

create or replace function private.sync_subcontract_custody_variant()
returns trigger
language plpgsql
set search_path to 'public','private','pg_temp'
as $function$
declare v_variant_id uuid;
begin
  select variant_id into v_variant_id
  from public.subcontract_jobs
  where id=new.subcontract_job_id;
  if new.variant_id is not null and new.variant_id is distinct from v_variant_id then
    raise exception 'Custody variant must match its subcontract job output variant'
      using errcode='23514';
  end if;
  new.variant_id:=v_variant_id;
  return new;
end
$function$;

drop trigger if exists subcontract_operation_custody_sync_variant on public.subcontract_operation_custody_transactions;
create trigger subcontract_operation_custody_sync_variant
before insert or update of subcontract_job_id,variant_id on public.subcontract_operation_custody_transactions
for each row execute function private.sync_subcontract_custody_variant();

create or replace function private.sync_subcontract_receipt_movement_variant()
returns trigger
language plpgsql
set search_path to 'public','private','pg_temp'
as $function$
declare v_variant_id uuid;
begin
  if new.subcontract_job_receipt_id is not null then
    select variant_id into v_variant_id
    from public.subcontract_job_receipts
    where id=new.subcontract_job_receipt_id;
    if not found then
      raise exception 'Subcontract receipt linked to stock movement was not found'
        using errcode='23503';
    end if;
    if new.variant_id is not null and new.variant_id is distinct from v_variant_id then
      raise exception 'Stock movement variant must match its subcontract receipt'
        using errcode='23514';
    end if;
    new.variant_id:=v_variant_id;
  end if;
  return new;
end
$function$;

drop trigger if exists stock_movements_sync_subcontract_receipt_variant on public.stock_movements;
create trigger stock_movements_sync_subcontract_receipt_variant
before insert or update of subcontract_job_receipt_id,variant_id on public.stock_movements
for each row execute function private.sync_subcontract_receipt_movement_variant();

create or replace function private.create_subcontract_job_with_variant_impl(
  p_organization_id uuid,
  p_branch_id uuid,
  p_job_number text,
  p_subcontractor_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_planned_quantity numeric,
  p_expected_return_date date,
  p_materials jsonb
) returns uuid
language plpgsql
security definer
set search_path to 'public','private','pg_temp'
as $function$
declare
  v_party public.parties%rowtype;
  v_product public.products%rowtype;
  v_id uuid;
  v_line jsonb;
  v_material public.products%rowtype;
  v_material_variant_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if not private.has_permission('subcontracting.manage',p_branch_id) then
    raise exception 'You do not have permission to create subcontract jobs' using errcode='42501';
  end if;
  if not exists(
    select 1 from public.branches
    where id=p_branch_id and organization_id=p_organization_id
  ) then
    raise exception 'Branch does not belong to organization' using errcode='22023';
  end if;

  select * into v_party
  from public.parties
  where id=p_subcontractor_id and organization_id=p_organization_id
    and is_active and party_kind in ('subcontractor','supplier','both');
  if not found then
    raise exception 'Subcontractor is invalid or inactive' using errcode='22023';
  end if;

  select * into v_product
  from public.products
  where id=p_product_id and organization_id=p_organization_id
    and is_active and product_kind='finished_good';
  if not found then
    raise exception 'Subcontracted output must be an active finished good' using errcode='22023';
  end if;

  if p_variant_id is not null and not exists(
    select 1 from public.product_variants
    where id=p_variant_id and product_id=p_product_id
  ) then
    raise exception 'Selected output variant does not belong to the finished product'
      using errcode='22023';
  end if;

  if p_planned_quantity<=0 or nullif(trim(p_job_number),'') is null
     or jsonb_typeof(coalesce(p_materials,'[]'::jsonb))<>'array'
     or jsonb_array_length(coalesce(p_materials,'[]'::jsonb))=0 then
    raise exception 'Subcontract job and material details are required'
      using errcode='22023';
  end if;

  insert into public.subcontract_jobs(
    organization_id,branch_id,job_number,subcontractor_id,product_id,variant_id,
    planned_quantity,status,expected_return_date
  ) values(
    p_organization_id,p_branch_id,upper(trim(p_job_number)),p_subcontractor_id,
    p_product_id,p_variant_id,p_planned_quantity,'draft',p_expected_return_date
  ) returning id into v_id;

  for v_line in select value from jsonb_array_elements(p_materials) loop
    select * into v_material
    from public.products
    where id=(v_line->>'material_product_id')::uuid
      and organization_id=p_organization_id and is_active;
    if not found or v_material.id=p_product_id then
      raise exception 'Subcontract material is invalid' using errcode='22023';
    end if;

    if coalesce((v_line->>'quantity')::numeric,0)<=0 then
      raise exception 'Planned material quantity must be positive' using errcode='22023';
    end if;

    v_material_variant_id:=nullif(v_line->>'variant_id','')::uuid;
    if v_material_variant_id is not null and not exists(
      select 1 from public.product_variants
      where id=v_material_variant_id and product_id=v_material.id
    ) then
      raise exception 'Material variant does not belong to its material product'
        using errcode='22023';
    end if;

    insert into public.subcontract_job_materials(
      subcontract_job_id,material_product_id,variant_id,unit_code,planned_quantity
    ) values(
      v_id,v_material.id,v_material_variant_id,v_material.base_unit,
      (v_line->>'quantity')::numeric
    );
  end loop;

  insert into public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data
  ) values(
    p_organization_id,p_branch_id,auth.uid(),'subcontract_job.created',
    'subcontract_jobs',v_id,
    jsonb_build_object(
      'status','draft','planned_quantity',p_planned_quantity,
      'product_id',p_product_id,'variant_id',p_variant_id
    )
  );
  return v_id;
end
$function$;

revoke all on function private.create_subcontract_job_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb)
  from public,anon,authenticated;
grant execute on function private.create_subcontract_job_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb)
  to authenticated;

create or replace function public.create_subcontract_job_with_variant(
  p_organization_id uuid,
  p_branch_id uuid,
  p_job_number text,
  p_subcontractor_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_planned_quantity numeric,
  p_expected_return_date date,
  p_materials jsonb
) returns uuid
language sql
set search_path to 'public','private','pg_temp'
as $function$
  select private.create_subcontract_job_with_variant_impl(
    p_organization_id,p_branch_id,p_job_number,p_subcontractor_id,
    p_product_id,p_variant_id,p_planned_quantity,p_expected_return_date,p_materials
  );
$function$;

revoke all on function public.create_subcontract_job_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb)
  from public,anon;
grant execute on function public.create_subcontract_job_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,jsonb)
  to authenticated;
