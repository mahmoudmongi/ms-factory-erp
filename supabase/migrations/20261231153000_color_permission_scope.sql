-- Colour catalogue permissions follow the items module.
-- `private.permission_level_for` derives a module from the permission prefix, so a `colors.*`
-- code has no module to fall back on: only an explicit role grant or a matching item permission
-- can authorise it. Super Admin manages every module through module access, so it needs the
-- explicit grant, and every colour check must also accept the items permission.
insert into public.role_permissions(role_id, permission_id)
select r.id, p.id
from public.roles r
join public.permissions p on p.code in ('colors.view', 'colors.manage')
where r.code = 'super_admin'
on conflict do nothing;

drop policy if exists colors_select on public.colors;
create policy colors_select on public.colors for select to authenticated
  using (private.has_org_permission(array['colors.view','colors.manage','products.view'], organization_id));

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
  if not private.has_org_permission(array['colors.manage','products.manage'], p_organization_id) then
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
  if not private.has_org_permission(array['colors.manage','products.manage'], v_before.organization_id) then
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
  if not private.has_org_permission(array['colors.manage','products.manage'], v_before.organization_id) then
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

revoke all on function private.create_color_impl(uuid,text,text,text,text), private.update_color_impl(uuid,text,text,text,text), private.set_color_active_impl(uuid,boolean) from public, anon;
grant execute on function private.create_color_impl(uuid,text,text,text,text), private.update_color_impl(uuid,text,text,text,text), private.set_color_active_impl(uuid,boolean) to authenticated;
