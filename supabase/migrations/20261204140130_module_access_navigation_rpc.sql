
drop policy if exists user_module_access_select on public.user_module_access;
create policy user_module_access_select on public.user_module_access for select to authenticated
using (private.has_permission('users.view') or private.has_permission('users.manage'));

create or replace function private.get_my_module_access_impl(p_branch_id uuid)
returns table(module_code text,access_level text)
language plpgsql stable security definer set search_path=''
as $function$
declare v_module text;v_level text;v_override text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.is_active) then raise exception 'User is inactive' using errcode='42501'; end if;
 if not exists(select 1 from public.user_branch_access a where a.user_id=auth.uid() and a.branch_id=p_branch_id) then raise exception 'Branch access is not assigned' using errcode='42501'; end if;
 foreach v_module in array array['dashboard','sales','purchases','parties','products','warehouses','inventory','production','subcontracting','accounting','treasury','reports','users','settings'] loop
  v_override:=null;
  select a.access_level into v_override from public.user_module_access a
  where a.user_id=auth.uid() and a.module_code=v_module and (a.branch_id=p_branch_id or a.branch_id is null)
  order by (a.branch_id is not null) desc limit 1;
  if v_override is not null then
   v_level:=v_override;
  else
   select case when count(*)=0 then 'none'
    when bool_or(pe.code<>v_module||'.view') then 'write' else 'read' end
   into v_level
   from public.user_roles ur join public.role_permissions rp on rp.role_id=ur.role_id
   join public.permissions pe on pe.id=rp.permission_id
   where ur.user_id=auth.uid() and split_part(pe.code,'.',1)=v_module;
  end if;
  if v_level<>'none' then module_code:=v_module;access_level:=v_level;return next;end if;
 end loop;
end;$function$;

create or replace function public.get_my_module_access(p_branch_id uuid)
returns table(module_code text,access_level text)
language sql stable set search_path='public','private','pg_temp'
as $function$ select * from private.get_my_module_access_impl(p_branch_id); $function$;
revoke all on function private.get_my_module_access_impl(uuid) from public,anon;
grant execute on function private.get_my_module_access_impl(uuid) to authenticated;
revoke all on function public.get_my_module_access(uuid) from public,anon;
grant execute on function public.get_my_module_access(uuid) to authenticated;
