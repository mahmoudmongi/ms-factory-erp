-- Add master-data attributes required by the live catalog screens.
alter table public.products
  add column if not exists reorder_level numeric(18,4) not null default 0;

alter table public.warehouses
  add column if not exists location text not null default '';

create or replace function public.create_product_with_variants(
  p_organization_id uuid,
  p_sku text,
  p_name_ar text,
  p_name_en text,
  p_product_kind text,
  p_base_unit text,
  p_barcode text default null,
  p_reorder_level numeric default 0,
  p_variants jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_product_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if nullif(trim(p_sku), '') is null or nullif(trim(p_name_ar), '') is null then
    raise exception 'SKU and Arabic name are required' using errcode = '22023';
  end if;
  if p_reorder_level < 0 then
    raise exception 'Reorder level cannot be negative' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_variants, '[]'::jsonb)) <> 'array' then
    raise exception 'Variants must be a JSON array' using errcode = '22023';
  end if;

  insert into public.products (
    organization_id, sku, name_ar, name_en, product_kind, base_unit, barcode, reorder_level
  ) values (
    p_organization_id, upper(trim(p_sku)), trim(p_name_ar), nullif(trim(p_name_en), ''),
    p_product_kind, p_base_unit, nullif(trim(p_barcode), ''), p_reorder_level
  )
  returning id into v_product_id;

  insert into public.product_variants (product_id, size_code, color_code, barcode, attributes)
  select
    v_product_id,
    nullif(trim(v->>'size_code'), ''),
    nullif(trim(v->>'color_code'), ''),
    nullif(trim(v->>'barcode'), ''),
    coalesce(v->'attributes', '{}'::jsonb)
  from jsonb_array_elements(coalesce(p_variants, '[]'::jsonb)) v;

  return v_product_id;
end;
$$;

revoke all on function public.create_product_with_variants(uuid,text,text,text,text,text,text,numeric,jsonb) from public, anon;
grant execute on function public.create_product_with_variants(uuid,text,text,text,text,text,text,numeric,jsonb) to authenticated;
