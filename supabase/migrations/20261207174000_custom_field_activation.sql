create or replace function private.set_custom_field_definition_active_impl(p_field_id uuid,p_is_active boolean)
returns void language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare d public.custom_field_definitions%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into d from public.custom_field_definitions where id=p_field_id for update;
 if not found then raise exception 'Custom field definition was not found' using errcode='P0002'; end if;
 if not private.has_org_permission(array['settings.manage']::text[],d.organization_id) then
  raise exception 'You do not have permission to manage custom fields' using errcode='42501';
 end if;
 update public.custom_field_definitions set is_active=coalesce(p_is_active,false),updated_by=auth.uid(),updated_at=now() where id=d.id;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(d.organization_id,auth.uid(),case when p_is_active then 'custom_field.activated' else 'custom_field.deactivated' end,
  'custom_field_definitions',d.id,jsonb_build_object('is_active',d.is_active),jsonb_build_object('is_active',coalesce(p_is_active,false)));
end;
$$;

revoke all on function private.set_custom_field_definition_active_impl(uuid,boolean) from public,anon;
grant execute on function private.set_custom_field_definition_active_impl(uuid,boolean) to authenticated;

create or replace function public.set_custom_field_definition_active(p_field_id uuid,p_is_active boolean)
returns void language sql security invoker set search_path=public,private,pg_temp
as $$ select private.set_custom_field_definition_active_impl(p_field_id,p_is_active); $$;

revoke all on function public.set_custom_field_definition_active(uuid,boolean) from public,anon;
grant execute on function public.set_custom_field_definition_active(uuid,boolean) to authenticated;
