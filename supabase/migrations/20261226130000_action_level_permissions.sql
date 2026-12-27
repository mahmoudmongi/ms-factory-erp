-- Owner-approved 2026-12-26: permissions are set per screen action, not only per
-- module. A module level still decides whether the screen exists at all; an action
-- row then decides what the person may do inside it. Resolution order:
--   module 'none'  -> nothing, the screen is hidden
--   action override (branch row before global row) -> none / read / write
--   module read    -> *.view codes only
--   module write   -> every code of the module
--   no module row  -> the role's permission grants it
-- Nothing here widens a permission that the old resolver returned, so existing
-- accounts keep exactly the access they had until an override is written.

create table if not exists public.user_action_access (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  permission_code text not null references public.permissions(code) on update cascade on delete cascade,
  access_level text not null check (access_level in ('none','read','write')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists user_action_access_scope_uq
  on public.user_action_access(user_id, branch_id, permission_code) nulls not distinct;
create index if not exists user_action_access_lookup_idx
  on public.user_action_access(user_id, permission_code);

alter table public.user_action_access enable row level security;

drop policy if exists user_action_access_select on public.user_action_access;
create policy user_action_access_select on public.user_action_access for select to authenticated
using (private.has_permission('users.manage') or private.has_permission('users.view'));

revoke all on public.user_action_access from public, anon, authenticated;
grant select on public.user_action_access to authenticated;

create or replace function private.permission_level_for(p_user_id uuid, p_code text, p_branch_id uuid default null)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_module text := split_part(p_code,'.',1);
  v_module_level text;
  v_override text;
  v_is_read boolean := (p_code like '%.view');
begin
  if p_user_id is null then return 'none'; end if;
  if not exists (select 1 from public.profiles pr where pr.id=p_user_id and pr.is_active) then return 'none'; end if;
  if p_branch_id is not null and not exists (
    select 1 from public.user_branch_access uba where uba.user_id=p_user_id and uba.branch_id=p_branch_id
  ) then return 'none'; end if;

  select uma.access_level into v_module_level
  from public.user_module_access uma
  where uma.user_id=p_user_id and uma.module_code=v_module
    and (uma.branch_id is null or uma.branch_id=p_branch_id)
  order by (uma.branch_id is not null) desc
  limit 1;

  if v_module_level = 'none' then return 'none'; end if;

  select uaa.access_level into v_override
  from public.user_action_access uaa
  where uaa.user_id=p_user_id and uaa.permission_code=p_code
    and (uaa.branch_id is null or uaa.branch_id=p_branch_id)
  order by (uaa.branch_id is not null) desc
  limit 1;

  if v_override is not null then
    if v_override = 'none' then return 'none'; end if;
    if v_override = 'read' then return case when v_is_read then 'read' else 'none' end; end if;
    return case when v_is_read then 'read' else 'write' end;
  end if;

  if v_module_level is not null then
    if v_module_level = 'write' then return case when v_is_read then 'read' else 'write' end; end if;
    return case when v_is_read then 'read' else 'none' end;
  end if;

  if exists (
    select 1
    from public.user_roles ur
    join public.role_permissions rp on rp.role_id=ur.role_id
    join public.permissions pe on pe.id=rp.permission_id
    where ur.user_id=p_user_id and pe.code=p_code
  ) then
    return case when v_is_read then 'read' else 'write' end;
  end if;

  return 'none';
end;
$function$;

create or replace function private.effective_permission_level(p_code text, p_branch_id uuid default null)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select private.permission_level_for((select auth.uid()), p_code, p_branch_id);
$function$;

create or replace function private.has_permission(p_code text, p_branch_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select private.permission_level_for((select auth.uid()), p_code, p_branch_id) <> 'none';
$function$;

create or replace function private.get_user_permission_matrix_impl(p_user_id uuid, p_branch_id uuid)
returns table(module_code text, permission_code text, description_ar text, description_en text, level text, override_level text)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_org uuid;
begin
  if (select auth.uid()) is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select b.organization_id into v_org
  from public.user_branch_access uba
  join public.branches b on b.id=uba.branch_id
  where uba.user_id=p_user_id and (p_branch_id is null or uba.branch_id=p_branch_id)
  limit 1;
  if v_org is null then raise exception 'Target user has no branch access' using errcode='22023'; end if;
  if not private.has_org_permission(array['users.manage'], v_org) then
    raise exception 'You are not allowed to read the permissions of this user' using errcode='42501';
  end if;

  return query
    select split_part(pe.code,'.',1),
           pe.code,
           pe.description_ar,
           pe.description_en,
           private.permission_level_for(p_user_id, pe.code, p_branch_id),
           (select uaa.access_level
              from public.user_action_access uaa
             where uaa.user_id=p_user_id and uaa.permission_code=pe.code
               and (uaa.branch_id is null or uaa.branch_id=p_branch_id)
             order by (uaa.branch_id is not null) desc
             limit 1)
    from public.permissions pe
    order by pe.code;
end;
$function$;

create or replace function private.save_user_action_permissions_impl(p_user_id uuid, p_branch_id uuid, p_entries jsonb, p_module_levels jsonb default '[]'::jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_org uuid;
  v_entry jsonb;
  v_level text;
  v_count integer := 0;
begin
  if (select auth.uid()) is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'You cannot change your own permissions' using errcode='42501';
  end if;

  select b.organization_id into v_org
  from public.user_branch_access uba
  join public.branches b on b.id=uba.branch_id
  where uba.user_id=p_user_id and (p_branch_id is null or uba.branch_id=p_branch_id)
  limit 1;
  if v_org is null then raise exception 'Target user has no branch access' using errcode='22023'; end if;
  if not private.has_org_permission(array['users.manage'], v_org) then
    raise exception 'You are not allowed to change the permissions of this user' using errcode='42501';
  end if;

  for v_entry in select * from jsonb_array_elements(coalesce(p_module_levels,'[]'::jsonb)) loop
    v_level := v_entry->>'level';
    if v_level = 'inherit' then
      delete from public.user_module_access
       where user_id=p_user_id and module_code=v_entry->>'module_code'
         and branch_id is not distinct from p_branch_id;
    elsif v_level in ('none','read','write') then
      insert into public.user_module_access(user_id,branch_id,module_code,access_level)
      values (p_user_id, p_branch_id, v_entry->>'module_code', v_level)
      on conflict (user_id, coalesce(branch_id,'00000000-0000-0000-0000-000000000000'::uuid), module_code)
      do update set access_level=excluded.access_level, updated_at=now();
    else
      raise exception 'Invalid module level %', v_level using errcode='22023';
    end if;
    v_count := v_count + 1;
  end loop;

  for v_entry in select * from jsonb_array_elements(coalesce(p_entries,'[]'::jsonb)) loop
    v_level := v_entry->>'level';
    if not exists (select 1 from public.permissions pe where pe.code = v_entry->>'code') then
      raise exception 'Unknown permission code %', v_entry->>'code' using errcode='22023';
    end if;

    if v_level = 'inherit' then
      delete from public.user_action_access
       where user_id=p_user_id and permission_code=v_entry->>'code'
         and branch_id is not distinct from p_branch_id;
    elsif v_level in ('none','read','write') then
      insert into public.user_action_access(user_id,branch_id,permission_code,access_level)
      values (p_user_id, p_branch_id, v_entry->>'code', v_level)
      on conflict (user_id, branch_id, permission_code)
      do update set access_level=excluded.access_level, updated_at=now();
    else
      raise exception 'Invalid access level %', v_level using errcode='22023';
    end if;
    v_count := v_count + 1;
  end loop;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data)
  values (v_org, p_branch_id, (select auth.uid()), 'user.permissions.updated', 'user', p_user_id,
          jsonb_build_object('sections', coalesce(p_module_levels,'[]'::jsonb), 'actions', coalesce(p_entries,'[]'::jsonb)));

  return v_count;
end;
$function$;

create or replace function private.get_my_permission_levels_impl(p_branch_id uuid)
returns table(permission_code text, level text)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if (select auth.uid()) is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active) then
    raise exception 'User is inactive' using errcode='42501';
  end if;
  return query
    select pe.code, private.permission_level_for((select auth.uid()), pe.code, p_branch_id)
    from public.permissions pe
    where private.permission_level_for((select auth.uid()), pe.code, p_branch_id) <> 'none'
    order by pe.code;
end;
$function$;

create or replace function public.get_user_permission_matrix(p_user_id uuid, p_branch_id uuid)
returns table(module_code text, permission_code text, description_ar text, description_en text, level text, override_level text)
language sql
stable
set search_path = 'public','private','pg_temp'
as $function$ select * from private.get_user_permission_matrix_impl(p_user_id, p_branch_id); $function$;

create or replace function public.save_user_action_permissions(p_user_id uuid, p_branch_id uuid, p_entries jsonb, p_module_levels jsonb default '[]'::jsonb)
returns integer
language sql
set search_path = 'public','private','pg_temp'
as $function$ select private.save_user_action_permissions_impl(p_user_id, p_branch_id, p_entries, p_module_levels); $function$;

create or replace function public.get_my_permission_levels(p_branch_id uuid)
returns table(permission_code text, level text)
language sql
stable
set search_path = 'public','private','pg_temp'
as $function$ select * from private.get_my_permission_levels_impl(p_branch_id); $function$;

revoke all on function private.permission_level_for(uuid,text,uuid) from public, anon, authenticated;
revoke all on function private.effective_permission_level(text,uuid) from public, anon, authenticated;
grant execute on function private.effective_permission_level(text,uuid) to authenticated;
revoke all on function private.has_permission(text,uuid) from public, anon;
grant execute on function private.has_permission(text,uuid) to authenticated;
revoke all on function private.get_user_permission_matrix_impl(uuid,uuid) from public, anon;
grant execute on function private.get_user_permission_matrix_impl(uuid,uuid) to authenticated;
revoke all on function private.save_user_action_permissions_impl(uuid,uuid,jsonb,jsonb) from public, anon;
grant execute on function private.save_user_action_permissions_impl(uuid,uuid,jsonb,jsonb) to authenticated;
revoke all on function private.get_my_permission_levels_impl(uuid) from public, anon;
grant execute on function private.get_my_permission_levels_impl(uuid) to authenticated;

revoke all on function public.get_user_permission_matrix(uuid,uuid) from public, anon;
grant execute on function public.get_user_permission_matrix(uuid,uuid) to authenticated;
revoke all on function public.save_user_action_permissions(uuid,uuid,jsonb,jsonb) from public, anon;
grant execute on function public.save_user_action_permissions(uuid,uuid,jsonb,jsonb) to authenticated;
revoke all on function public.get_my_permission_levels(uuid) from public, anon;
grant execute on function public.get_my_permission_levels(uuid) to authenticated;
