-- Central colour catalogue (organization scoped) + colour link on product variants.
-- A colour is a dimension of a variant, never a separate product. Historical variants keep
-- their recorded text in product_variants.color_code; color_id stays NULL until a colour is
-- linked, so old balances are never redistributed onto an invented default colour.

create table if not exists public.colors (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  name_ar text not null,
  name_en text,
  hex_code text,
  notes text,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint colors_name_ar_not_blank check (length(btrim(name_ar)) between 1 and 80),
  constraint colors_name_en_length check (name_en is null or length(btrim(name_en)) between 1 and 80),
  constraint colors_hex_format check (hex_code is null or hex_code ~ '^#[0-9A-Fa-f]{6}$'),
  constraint colors_notes_length check (notes is null or length(btrim(notes)) <= 500)
);

create unique index if not exists colors_org_name_ar_key
  on public.colors(organization_id, lower(btrim(name_ar)));
create unique index if not exists colors_org_name_en_key
  on public.colors(organization_id, lower(btrim(name_en)))
  where name_en is not null and length(btrim(name_en)) > 0;
create index if not exists colors_org_active_idx
  on public.colors(organization_id, is_active);

alter table public.products
  add column if not exists has_colors boolean not null default false;

alter table public.product_variants
  add column if not exists color_id uuid references public.colors(id) on delete restrict;

create index if not exists product_variants_color_idx
  on public.product_variants(color_id) where color_id is not null;
create index if not exists product_variants_product_color_idx
  on public.product_variants(product_id, color_id) where color_id is not null;

-- Keep color_code (the legacy text every report and label already reads) in step with the
-- catalogue name, and refuse a colour from another organization on a variant.
create or replace function private.enforce_variant_color_org()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_color public.colors%rowtype;
begin
  if new.color_id is null then
    return new;
  end if;
  select c.* into v_color from public.colors c where c.id = new.color_id;
  if not found then
    raise exception 'Colour not found' using errcode = '23503';
  end if;
  if not exists (
    select 1 from public.products p
    where p.id = new.product_id and p.organization_id = v_color.organization_id
  ) then
    raise exception 'Colour does not belong to this item organization' using errcode = '23514';
  end if;
  if nullif(btrim(coalesce(new.color_code, '')), '') is null then
    new.color_code := btrim(v_color.name_ar);
  end if;
  return new;
end $$;

drop trigger if exists product_variants_color_org on public.product_variants;
create trigger product_variants_color_org
  before insert or update of color_id, product_id, color_code on public.product_variants
  for each row execute function private.enforce_variant_color_org();

revoke all on function private.enforce_variant_color_org() from public, anon, authenticated;

alter table public.colors enable row level security;

drop policy if exists colors_select on public.colors;
create policy colors_select on public.colors for select to authenticated
  using (private.has_org_permission(array['colors.view','colors.manage'], organization_id));

revoke all on public.colors from public, anon, authenticated;
grant select on public.colors to authenticated;

insert into public.permissions(code, description_ar, description_en) values
  ('colors.view', 'عرض دليل الألوان', 'View the colour catalogue'),
  ('colors.manage', 'إدارة دليل الألوان وربطها بالأصناف', 'Manage the colour catalogue and item colours')
on conflict (code) do nothing;

insert into public.role_permissions(role_id, permission_id)
select distinct rp.role_id, target.id
from public.role_permissions rp
join public.permissions source on source.id = rp.permission_id
cross join (select id from public.permissions where code = 'colors.view') target
where source.code in ('products.view','inventory.view','purchases.view','sales.view','production.view','reports.view')
on conflict do nothing;

insert into public.role_permissions(role_id, permission_id)
select distinct rp.role_id, target.id
from public.role_permissions rp
join public.permissions source on source.id = rp.permission_id
cross join (select id from public.permissions where code = 'colors.manage') target
where source.code = 'products.manage'
on conflict do nothing;

-- Create a colour in the caller's organization. Duplicate names (Arabic or English, case and
-- surrounding spaces ignored) are rejected instead of silently merged.
create or replace function private.create_color_impl(
  p_organization_id uuid,
  p_name_ar text,
  p_name_en text default null,
  p_hex_code text default null,
  p_notes text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_name_ar text := btrim(coalesce(p_name_ar, ''));
  v_name_en text := nullif(btrim(coalesce(p_name_en, '')), '');
  v_hex text := nullif(btrim(coalesce(p_hex_code, '')), '');
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not private.has_org_permission(array['colors.manage'], p_organization_id) then
    raise exception 'Colour management permission required' using errcode = '42501';
  end if;
  if v_name_ar = '' then
    raise exception 'Arabic colour name is required' using errcode = '22023';
  end if;
  if v_hex is not null and v_hex !~ '^#[0-9A-Fa-f]{6}$' then
    raise exception 'Colour code must look like #RRGGBB' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.colors c
    where c.organization_id = p_organization_id
      and (lower(btrim(c.name_ar)) = lower(v_name_ar)
        or (v_name_en is not null and lower(btrim(coalesce(c.name_en, ''))) = lower(v_name_en)))
  ) then
    raise exception 'This colour already exists in the catalogue' using errcode = '23505';
  end if;

  insert into public.colors(organization_id, name_ar, name_en, hex_code, notes, created_by)
  values (p_organization_id, v_name_ar, v_name_en, upper(v_hex), v_notes, auth.uid())
  returning id into v_id;

  insert into public.audit_log(organization_id, actor_id, action, entity_type, entity_id, after_data)
  values (p_organization_id, auth.uid(), 'colors.created', 'colors', v_id,
    jsonb_build_object('name_ar', v_name_ar, 'name_en', v_name_en, 'hex_code', upper(v_hex)));
  return v_id;
end $$;

create or replace function public.create_color(
  p_organization_id uuid,
  p_name_ar text,
  p_name_en text default null,
  p_hex_code text default null,
  p_notes text default null
) returns uuid
language sql
set search_path = ''
as $$ select private.create_color_impl(p_organization_id, p_name_ar, p_name_en, p_hex_code, p_notes); $$;

create or replace function private.update_color_impl(
  p_color_id uuid,
  p_name_ar text,
  p_name_en text default null,
  p_hex_code text default null,
  p_notes text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before public.colors%rowtype;
  v_name_ar text := btrim(coalesce(p_name_ar, ''));
  v_name_en text := nullif(btrim(coalesce(p_name_en, '')), '');
  v_hex text := nullif(btrim(coalesce(p_hex_code, '')), '');
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into v_before from public.colors where id = p_color_id for update;
  if not found then
    raise exception 'Colour not found' using errcode = 'P0002';
  end if;
  if not private.has_org_permission(array['colors.manage'], v_before.organization_id) then
    raise exception 'Colour management permission required' using errcode = '42501';
  end if;
  if v_name_ar = '' then
    raise exception 'Arabic colour name is required' using errcode = '22023';
  end if;
  if v_hex is not null and v_hex !~ '^#[0-9A-Fa-f]{6}$' then
    raise exception 'Colour code must look like #RRGGBB' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.colors c
    where c.organization_id = v_before.organization_id and c.id <> p_color_id
      and (lower(btrim(c.name_ar)) = lower(v_name_ar)
        or (v_name_en is not null and lower(btrim(coalesce(c.name_en, ''))) = lower(v_name_en)))
  ) then
    raise exception 'This colour already exists in the catalogue' using errcode = '23505';
  end if;

  update public.colors
  set name_ar = v_name_ar, name_en = v_name_en, hex_code = upper(v_hex), notes = v_notes, updated_at = now()
  where id = p_color_id;

  update public.product_variants
  set color_code = v_name_ar
  where color_id = p_color_id and color_code is distinct from v_name_ar;

  insert into public.audit_log(organization_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_before.organization_id, auth.uid(), 'colors.updated', 'colors', p_color_id,
    jsonb_build_object('name_ar', v_before.name_ar, 'name_en', v_before.name_en, 'hex_code', v_before.hex_code, 'notes', v_before.notes),
    jsonb_build_object('name_ar', v_name_ar, 'name_en', v_name_en, 'hex_code', upper(v_hex), 'notes', v_notes));
end $$;

create or replace function public.update_color(
  p_color_id uuid,
  p_name_ar text,
  p_name_en text default null,
  p_hex_code text default null,
  p_notes text default null
) returns void
language sql
set search_path = ''
as $$ select private.update_color_impl(p_color_id, p_name_ar, p_name_en, p_hex_code, p_notes); $$;

create or replace function private.set_color_active_impl(p_color_id uuid, p_is_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before public.colors%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into v_before from public.colors where id = p_color_id for update;
  if not found then
    raise exception 'Colour not found' using errcode = 'P0002';
  end if;
  if not private.has_org_permission(array['colors.manage'], v_before.organization_id) then
    raise exception 'Colour management permission required' using errcode = '42501';
  end if;
  if p_is_active is null or v_before.is_active = p_is_active then
    return;
  end if;
  update public.colors set is_active = p_is_active, updated_at = now() where id = p_color_id;
  insert into public.audit_log(organization_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_before.organization_id, auth.uid(),
    case when p_is_active then 'colors.activated' else 'colors.deactivated' end,
    'colors', p_color_id,
    jsonb_build_object('is_active', v_before.is_active),
    jsonb_build_object('is_active', p_is_active));
end $$;

create or replace function public.set_color_active(p_color_id uuid, p_is_active boolean)
returns void
language sql
set search_path = ''
as $$ select private.set_color_active_impl(p_color_id, p_is_active); $$;

-- Attach a catalogue colour to an item and return the variant to post against.
-- Idempotent: the same (item, colour, size) always resolves to one variant, and a legacy
-- text variant with the same colour name is adopted instead of duplicated.
create or replace function private.ensure_product_color_variant_impl(
  p_product_id uuid,
  p_color_id uuid,
  p_size_code text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_color public.colors%rowtype;
  v_size text := nullif(upper(btrim(coalesce(p_size_code, ''))), '');
  v_variant_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into v_product from public.products where id = p_product_id;
  if not found then
    raise exception 'Item not found' using errcode = 'P0002';
  end if;
  if not private.has_org_permission(array['colors.manage','products.manage'], v_product.organization_id) then
    raise exception 'Colour management permission required' using errcode = '42501';
  end if;
  select * into v_color from public.colors where id = p_color_id;
  if not found then
    raise exception 'Colour not found' using errcode = 'P0002';
  end if;
  if v_color.organization_id <> v_product.organization_id then
    raise exception 'Colour does not belong to this item organization' using errcode = '23514';
  end if;

  select id into v_variant_id
  from public.product_variants
  where product_id = p_product_id and color_id = p_color_id and size_code is not distinct from v_size
  for update;
  if found then
    return v_variant_id;
  end if;

  select id into v_variant_id
  from public.product_variants
  where product_id = p_product_id and color_id is null
    and size_code is not distinct from v_size
    and lower(btrim(coalesce(color_code, ''))) = lower(btrim(v_color.name_ar))
  for update;
  if found then
    update public.product_variants set color_id = p_color_id where id = v_variant_id;
    update public.products set has_colors = true where id = p_product_id and not has_colors;
    return v_variant_id;
  end if;

  if not v_color.is_active then
    raise exception 'This colour is inactive' using errcode = '22023';
  end if;

  begin
    insert into public.product_variants(product_id, size_code, color_code, color_id, attributes)
    values (p_product_id, v_size, btrim(v_color.name_ar), p_color_id, '{}'::jsonb)
    returning id into v_variant_id;
  exception when unique_violation then
    select id into v_variant_id
    from public.product_variants
    where product_id = p_product_id and color_id = p_color_id and size_code is not distinct from v_size
    limit 1;
    if v_variant_id is null then
      raise;
    end if;
  end;

  update public.products set has_colors = true where id = p_product_id and not has_colors;

  insert into public.audit_log(organization_id, actor_id, action, entity_type, entity_id, after_data)
  values (v_product.organization_id, auth.uid(), 'colors.item_linked', 'product_variants', v_variant_id,
    jsonb_build_object('product_id', p_product_id, 'color_id', p_color_id, 'size_code', v_size));
  return v_variant_id;
end $$;

create or replace function public.ensure_product_color_variant(
  p_product_id uuid,
  p_color_id uuid,
  p_size_code text default null
) returns uuid
language sql
set search_path = ''
as $$ select private.ensure_product_color_variant_impl(p_product_id, p_color_id, p_size_code); $$;

revoke all on function private.create_color_impl(uuid,text,text,text,text), private.update_color_impl(uuid,text,text,text,text), private.set_color_active_impl(uuid,boolean), private.ensure_product_color_variant_impl(uuid,uuid,text) from public, anon;
grant execute on function private.create_color_impl(uuid,text,text,text,text), private.update_color_impl(uuid,text,text,text,text), private.set_color_active_impl(uuid,boolean), private.ensure_product_color_variant_impl(uuid,uuid,text) to authenticated;

revoke all on function public.create_color(uuid,text,text,text,text), public.update_color(uuid,text,text,text,text), public.set_color_active(uuid,boolean), public.ensure_product_color_variant(uuid,uuid,text) from public, anon;
grant execute on function public.create_color(uuid,text,text,text,text), public.update_color(uuid,text,text,text,text), public.set_color_active(uuid,boolean), public.ensure_product_color_variant(uuid,uuid,text) to authenticated;

-- Quantity balances per colour. Stock movements stay the only source of truth; the view only
-- groups them. Rows with no variant and no recorded colour text are the explicit
-- "unclassified" bucket, so item totals still equal the sum of their colour rows.
create or replace view public.stock_balances_by_color
with (security_invoker = true, security_barrier = true) as
select
  organization_id,
  branch_id,
  warehouse_id,
  product_id,
  color_id,
  color_name_ar,
  color_name_en,
  hex_code,
  color_source,
  sum(quantity_in - quantity_out) as quantity,
  count(*)::integer as movement_count,
  max(movement_date) as last_movement_date
from (
  select
    sm.organization_id,
    sm.branch_id,
    sm.warehouse_id,
    sm.product_id,
    sm.quantity_in,
    sm.quantity_out,
    sm.movement_date,
    pv.color_id,
    coalesce(c.name_ar, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_ar,
    coalesce(c.name_en, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_en,
    c.hex_code,
    case
      when pv.color_id is not null then 'catalog'
      when nullif(btrim(coalesce(pv.color_code, '')), '') is not null then 'legacy_text'
      else 'unclassified'
    end as color_source
  from public.stock_movements sm
  left join public.product_variants pv on pv.id = sm.variant_id
  left join public.colors c on c.id = pv.color_id
) grouped
group by organization_id, branch_id, warehouse_id, product_id, color_id,
  color_name_ar, color_name_en, hex_code, color_source;

revoke all on public.stock_balances_by_color from public, anon;
grant select on public.stock_balances_by_color to authenticated;

-- Link the colour names already recorded on historical variants. Exact name match only; no
-- default colour is invented and no balance is moved.
insert into public.colors(organization_id, name_ar)
select distinct p.organization_id, btrim(pv.color_code)
from public.product_variants pv
join public.products p on p.id = pv.product_id
where nullif(btrim(coalesce(pv.color_code, '')), '') is not null
  and pv.color_id is null
on conflict (organization_id, lower(btrim(name_ar))) do nothing;

update public.product_variants pv
set color_id = c.id
from public.products p, public.colors c
where p.id = pv.product_id
  and pv.color_id is null
  and c.organization_id = p.organization_id
  and lower(btrim(c.name_ar)) = lower(btrim(pv.color_code));

update public.products p
set has_colors = true
where not p.has_colors
  and exists (
    select 1 from public.product_variants v
    where v.product_id = p.id
      and (v.color_id is not null or nullif(btrim(coalesce(v.color_code, '')), '') is not null)
  );
