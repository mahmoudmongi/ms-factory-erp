-- Variant-specific BOMs and in-house production orders for size/color-aware manufacturing.

alter table public.boms
  add column if not exists variant_id uuid references public.product_variants(id) on delete restrict;
alter table public.bom_lines
  add column if not exists variant_id uuid references public.product_variants(id) on delete restrict;
alter table public.production_orders
  add column if not exists variant_id uuid references public.product_variants(id) on delete restrict;

alter table public.boms drop constraint if exists boms_product_id_version_key;
create unique index if not exists boms_product_variant_version_uidx
  on public.boms(product_id,coalesce(variant_id,'00000000-0000-0000-0000-000000000000'::uuid),version);
create index if not exists boms_variant_idx on public.boms(variant_id) where variant_id is not null;
create index if not exists bom_lines_variant_idx on public.bom_lines(variant_id) where variant_id is not null;
create index if not exists production_orders_variant_idx on public.production_orders(variant_id) where variant_id is not null;

create or replace function private.validate_bom_output_variant()
returns trigger language plpgsql set search_path to 'public','private','pg_temp'
as $function$
begin
  if new.variant_id is not null and not exists(
    select 1 from public.product_variants where id=new.variant_id and product_id=new.product_id
  ) then
    raise exception 'BOM output variant does not belong to its finished product' using errcode='23514';
  end if;
  return new;
end
$function$;
drop trigger if exists boms_validate_output_variant on public.boms;
create trigger boms_validate_output_variant
before insert or update of product_id,variant_id on public.boms
for each row execute function private.validate_bom_output_variant();

create or replace function private.validate_bom_material_variant()
returns trigger language plpgsql set search_path to 'public','private','pg_temp'
as $function$
begin
  if new.variant_id is not null and not exists(
    select 1 from public.product_variants where id=new.variant_id and product_id=new.material_product_id
  ) then
    raise exception 'BOM material variant does not belong to its material product' using errcode='23514';
  end if;
  return new;
end
$function$;
drop trigger if exists bom_lines_validate_material_variant on public.bom_lines;
create trigger bom_lines_validate_material_variant
before insert or update of material_product_id,variant_id on public.bom_lines
for each row execute function private.validate_bom_material_variant();

create or replace function private.validate_production_order_variant()
returns trigger language plpgsql set search_path to 'public','private','pg_temp'
as $function$
declare v_bom_variant uuid;
begin
  if new.variant_id is not null and not exists(
    select 1 from public.product_variants where id=new.variant_id and product_id=new.product_id
  ) then
    raise exception 'Production output variant does not belong to its finished product' using errcode='23514';
  end if;
  if new.bom_id is not null then
    select variant_id into v_bom_variant from public.boms where id=new.bom_id and product_id=new.product_id;
    if not found or v_bom_variant is distinct from new.variant_id then
      raise exception 'Production order variant must match its selected BOM variant' using errcode='23514';
    end if;
  end if;
  return new;
end
$function$;
drop trigger if exists production_orders_validate_variant on public.production_orders;
create trigger production_orders_validate_variant
before insert or update of product_id,bom_id,variant_id on public.production_orders
for each row execute function private.validate_production_order_variant();

create or replace function private.validate_production_material_variant()
returns trigger language plpgsql set search_path to 'public','private','pg_temp'
as $function$
begin
  if new.variant_id is not null and not exists(
    select 1 from public.product_variants where id=new.variant_id and product_id=new.material_product_id
  ) then
    raise exception 'Production material variant does not belong to its material product' using errcode='23514';
  end if;
  return new;
end
$function$;
drop trigger if exists production_order_materials_validate_variant on public.production_order_materials;
create trigger production_order_materials_validate_variant
before insert or update of material_product_id,variant_id on public.production_order_materials
for each row execute function private.validate_production_material_variant();

create or replace function private.create_bom_with_variant_impl(
  p_product_id uuid,p_variant_id uuid,p_output_quantity numeric,p_lines jsonb
) returns uuid
language plpgsql security definer set search_path to 'public','private','pg_temp'
as $function$
declare
  v_product public.products%rowtype;
  v_bom_id uuid;
  v_line jsonb;
  v_material public.products%rowtype;
  v_material_variant_id uuid;
  v_version integer;
  v_quantity numeric;
  v_waste numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_product from public.products where id=p_product_id and is_active;
  if not found then raise exception 'Finished product not found or inactive' using errcode='P0002'; end if;
  if not private.has_org_permission(array['production.manage'],v_product.organization_id) then
    raise exception 'You do not have permission to manage this bill of materials' using errcode='42501';
  end if;
  if v_product.product_kind<>'finished_good' then raise exception 'BOM output must be a finished good' using errcode='22023'; end if;
  if p_variant_id is not null and not exists(
    select 1 from public.product_variants where id=p_variant_id and product_id=p_product_id
  ) then raise exception 'BOM output variant does not belong to the finished product' using errcode='22023'; end if;
  if p_output_quantity<=0 or jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then
    raise exception 'BOM output quantity and material lines are required' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_product_id::text||':'||coalesce(p_variant_id::text,'base')||':bom',0));
  select coalesce(max(version),0)+1 into v_version
  from public.boms where product_id=p_product_id and variant_id is not distinct from p_variant_id;
  update public.boms set is_active=false
  where product_id=p_product_id and variant_id is not distinct from p_variant_id and is_active;
  insert into public.boms(product_id,variant_id,version,output_quantity,is_active)
  values(p_product_id,p_variant_id,v_version,p_output_quantity,true)
  returning id into v_bom_id;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    select * into v_material from public.products
    where id=(v_line->>'material_product_id')::uuid
      and organization_id=v_product.organization_id and is_active;
    if not found then raise exception 'BOM material is invalid or belongs to another organization' using errcode='22023'; end if;
    if v_material.id=p_product_id then raise exception 'A product cannot consume itself in its BOM' using errcode='22023'; end if;
    v_quantity:=coalesce((v_line->>'quantity')::numeric,0);
    v_waste:=coalesce((v_line->>'expected_waste_percent')::numeric,0);
    if v_quantity<=0 or v_waste<0 or v_waste>100 then
      raise exception 'BOM material quantity or expected waste is invalid' using errcode='22023';
    end if;
    v_material_variant_id:=nullif(v_line->>'variant_id','')::uuid;
    if v_material_variant_id is not null and not exists(
      select 1 from public.product_variants where id=v_material_variant_id and product_id=v_material.id
    ) then raise exception 'BOM material variant does not belong to its material product' using errcode='22023'; end if;
    insert into public.bom_lines(bom_id,material_product_id,variant_id,quantity,expected_waste_percent)
    values(v_bom_id,v_material.id,v_material_variant_id,v_quantity,v_waste);
  end loop;

  insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_product.organization_id,auth.uid(),'bom.created','boms',v_bom_id,
    jsonb_build_object('product_id',p_product_id,'variant_id',p_variant_id,'version',v_version));
  return v_bom_id;
end
$function$;

revoke all on function private.create_bom_with_variant_impl(uuid,uuid,numeric,jsonb) from public,anon,authenticated;
grant execute on function private.create_bom_with_variant_impl(uuid,uuid,numeric,jsonb) to authenticated;

create or replace function private.create_bom_impl(p_product_id uuid,p_output_quantity numeric,p_lines jsonb)
returns uuid language sql security definer set search_path to 'public','private','pg_temp'
as $function$
  select private.create_bom_with_variant_impl(p_product_id,null,p_output_quantity,p_lines);
$function$;

create or replace function public.create_bom_with_variant(
  p_product_id uuid,p_variant_id uuid,p_output_quantity numeric,p_lines jsonb
) returns uuid
language sql set search_path to 'public','private','pg_temp'
as $function$
  select private.create_bom_with_variant_impl(p_product_id,p_variant_id,p_output_quantity,p_lines);
$function$;
revoke all on function public.create_bom_with_variant(uuid,uuid,numeric,jsonb) from public,anon;
grant execute on function public.create_bom_with_variant(uuid,uuid,numeric,jsonb) to authenticated;

create or replace function private.create_production_order_with_variant_impl(
  p_organization_id uuid,p_branch_id uuid,p_order_number text,p_product_id uuid,
  p_variant_id uuid,p_bom_id uuid,p_planned_quantity numeric,p_planned_start date,p_planned_end date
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
     or (p_planned_start is not null and p_planned_end is not null and p_planned_start>p_planned_end) then
    raise exception 'Production order details are invalid' using errcode='22023';
  end if;
  insert into public.production_orders(
    organization_id,branch_id,order_number,product_id,variant_id,bom_id,
    planned_quantity,status,planned_start,planned_end
  ) values(
    p_organization_id,p_branch_id,upper(trim(p_order_number)),p_product_id,p_variant_id,p_bom_id,
    p_planned_quantity,'draft',p_planned_start,p_planned_end
  ) returning id into v_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(p_organization_id,p_branch_id,auth.uid(),'production_order.created','production_orders',v_id,
    jsonb_build_object('status','draft','planned_quantity',p_planned_quantity,'variant_id',p_variant_id));
  return v_id;
end
$function$;

revoke all on function private.create_production_order_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date)
  from public,anon,authenticated;
grant execute on function private.create_production_order_with_variant_impl(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date)
  to authenticated;

create or replace function private.create_production_order_impl(
  p_organization_id uuid,p_branch_id uuid,p_order_number text,p_product_id uuid,
  p_bom_id uuid,p_planned_quantity numeric,p_planned_start date,p_planned_end date
) returns uuid
language sql security definer set search_path to 'public','private','pg_temp'
as $function$
  select private.create_production_order_with_variant_impl(
    p_organization_id,p_branch_id,p_order_number,p_product_id,null,p_bom_id,
    p_planned_quantity,p_planned_start,p_planned_end
  );
$function$;

create or replace function public.create_production_order_with_variant(
  p_organization_id uuid,p_branch_id uuid,p_order_number text,p_product_id uuid,
  p_variant_id uuid,p_bom_id uuid,p_planned_quantity numeric,p_planned_start date,p_planned_end date
) returns uuid
language sql set search_path to 'public','private','pg_temp'
as $function$
  select private.create_production_order_with_variant_impl(
    p_organization_id,p_branch_id,p_order_number,p_product_id,p_variant_id,p_bom_id,
    p_planned_quantity,p_planned_start,p_planned_end
  );
$function$;
revoke all on function public.create_production_order_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date)
  from public,anon;
grant execute on function public.create_production_order_with_variant(uuid,uuid,text,uuid,uuid,uuid,numeric,date,date)
  to authenticated;

create or replace function private.release_production_order_impl(p_order_id uuid)
returns void language plpgsql security definer set search_path to 'public','private','pg_temp'
as $function$
declare v_order public.production_orders%rowtype;v_bom public.boms%rowtype;v_line record;v_unit text;v_required numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_order from public.production_orders where id=p_order_id for update;
  if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
  if not private.has_permission('production.manage',v_order.branch_id) then
    raise exception 'You do not have permission to release production orders' using errcode='42501';
  end if;
  if v_order.status<>'draft' then raise exception 'Only draft production orders can be released' using errcode='22023'; end if;
  select * into v_bom from public.boms
  where id=v_order.bom_id and product_id=v_order.product_id
    and variant_id is not distinct from v_order.variant_id and is_active;
  if not found then raise exception 'Active BOM for this product variant is missing' using errcode='23514'; end if;
  for v_line in select * from public.bom_lines where bom_id=v_bom.id loop
    select base_unit into v_unit from public.products
    where id=v_line.material_product_id and organization_id=v_order.organization_id and is_active;
    if not found then raise exception 'A BOM material is inactive or outside the organization' using errcode='23514'; end if;
    v_required:=round((v_order.planned_quantity/v_bom.output_quantity)*v_line.quantity*(1+v_line.expected_waste_percent/100),6);
    insert into public.production_order_materials(
      production_order_id,material_product_id,variant_id,unit_code,planned_quantity
    ) values(p_order_id,v_line.material_product_id,v_line.variant_id,v_unit,v_required);
  end loop;
  update public.production_orders set status='released' where id=p_order_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_order.organization_id,v_order.branch_id,auth.uid(),'production_order.released','production_orders',p_order_id,
    jsonb_build_object('status','draft'),
    jsonb_build_object('status','released','variant_id',v_order.variant_id));
end
$function$;

create or replace function private.sync_production_receipt_variant()
returns trigger language plpgsql set search_path to 'public','private','pg_temp'
as $function$
declare v_variant_id uuid;
begin
  select variant_id into v_variant_id from public.production_orders where id=new.production_order_id;
  if new.variant_id is not null and new.variant_id is distinct from v_variant_id then
    raise exception 'Production receipt variant must match its production order' using errcode='23514';
  end if;
  new.variant_id:=v_variant_id;
  return new;
end
$function$;
drop trigger if exists production_receipts_sync_variant on public.production_receipts;
create trigger production_receipts_sync_variant
before insert or update of production_order_id,variant_id on public.production_receipts
for each row execute function private.sync_production_receipt_variant();

create or replace function private.sync_production_receipt_movement_variant()
returns trigger language plpgsql set search_path to 'public','private','pg_temp'
as $function$
declare v_variant_id uuid;
begin
  if new.movement_type='production_receipt' and new.production_order_id is not null then
    select variant_id into v_variant_id from public.production_orders where id=new.production_order_id;
    if new.variant_id is not null and new.variant_id is distinct from v_variant_id then
      raise exception 'Production stock movement variant must match its production order' using errcode='23514';
    end if;
    new.variant_id:=v_variant_id;
  end if;
  return new;
end
$function$;
drop trigger if exists stock_movements_sync_production_receipt_variant on public.stock_movements;
create trigger stock_movements_sync_production_receipt_variant
before insert or update of movement_type,production_order_id,variant_id on public.stock_movements
for each row execute function private.sync_production_receipt_movement_variant();
