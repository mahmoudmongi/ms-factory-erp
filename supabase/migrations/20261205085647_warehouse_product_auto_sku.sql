-- Generate product SKUs from the selected default warehouse, atomically and without collisions.
alter table public.products
  add column if not exists default_warehouse_id uuid references public.warehouses(id) on delete set null;

create index if not exists products_default_warehouse_idx
  on public.products(default_warehouse_id) where default_warehouse_id is not null;

create or replace function public.create_product_for_warehouse(
  p_organization_id uuid,
  p_warehouse_id uuid,
  p_name_ar text,
  p_name_en text,
  p_product_kind text,
  p_base_unit text,
  p_barcode text default null,
  p_reorder_level numeric default 0,
  p_variants jsonb default '[]'::jsonb
) returns table(product_id uuid, sku text)
language plpgsql
set search_path = 'public','private','pg_temp'
as $function$
declare
  v_prefix text;
  v_next bigint;
  v_sku text;
  v_product_id uuid;
  v_org_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if not private.has_org_permission(array['products.manage']::text[],p_organization_id) then
    raise exception 'Product management permission required' using errcode='42501';
  end if;
  if nullif(trim(p_name_ar),'') is null or nullif(trim(p_base_unit),'') is null then
    raise exception 'Arabic name and base unit are required' using errcode='22023';
  end if;
  if coalesce(p_reorder_level,0)<0 then
    raise exception 'Reorder level cannot be negative' using errcode='22023';
  end if;
  if jsonb_typeof(coalesce(p_variants,'[]'::jsonb))<>'array' then
    raise exception 'Variants must be a JSON array' using errcode='22023';
  end if;

  select b.organization_id,
    upper(regexp_replace(b.code||'-'||w.code,'[^A-Z0-9-]','','g'))
  into v_org_id,v_prefix
  from public.warehouses w
  join public.branches b on b.id=w.branch_id
  where w.id=p_warehouse_id and b.organization_id=p_organization_id
    and w.is_active and b.is_active;
  if not found or v_org_id is distinct from p_organization_id or nullif(v_prefix,'') is null then
    raise exception 'Select an active warehouse in this organization' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':'||v_prefix,0));
  select coalesce(max(substring(p.sku from length(v_prefix)+2)::bigint),0)+1
    into v_next
  from public.products p
  where p.organization_id=p_organization_id
    and p.sku ~ ('^'||v_prefix||'-[0-9]+$');
  v_sku:=v_prefix||'-'||lpad(v_next::text,5,'0');

  insert into public.products(
    organization_id,sku,name_ar,name_en,product_kind,base_unit,barcode,reorder_level,default_warehouse_id
  ) values (
    p_organization_id,v_sku,trim(p_name_ar),nullif(trim(p_name_en),''),p_product_kind,
    upper(trim(p_base_unit)),nullif(trim(coalesce(p_barcode,'')),''),coalesce(p_reorder_level,0),p_warehouse_id
  ) returning id into v_product_id;

  insert into public.product_variants(product_id,size_code,color_code,barcode,attributes)
  select v_product_id,nullif(trim(v->>'size_code'),''),nullif(trim(v->>'color_code'),''),
    nullif(trim(v->>'barcode'),''),coalesce(v->'attributes','{}'::jsonb)
  from jsonb_array_elements(coalesce(p_variants,'[]'::jsonb)) v;

  return query select v_product_id,v_sku;
end;
$function$;

revoke all on function public.create_product_for_warehouse(uuid,uuid,text,text,text,text,text,numeric,jsonb) from public,anon;
grant execute on function public.create_product_for_warehouse(uuid,uuid,text,text,text,text,text,numeric,jsonb) to authenticated;
