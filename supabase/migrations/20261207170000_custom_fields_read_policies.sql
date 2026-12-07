create or replace function private.can_view_custom_field_record(
 p_organization_id uuid,p_branch_id uuid,p_entity_type text,p_entity_id uuid
)
returns boolean language sql stable security definer set search_path=public,private,pg_temp
as $$
 select exists(
  select 1 from private.resolve_custom_field_scope(p_entity_type,p_entity_id) s
  where s.organization_id=p_organization_id and s.branch_id is not distinct from p_branch_id
   and case when s.branch_id is null
    then private.has_org_permission(s.view_permissions,s.organization_id)
    else private.has_any_permission(s.view_permissions,s.branch_id)
   end
 );
$$;

revoke all on function private.can_view_custom_field_record(uuid,uuid,text,uuid) from public,anon;
grant execute on function private.can_view_custom_field_record(uuid,uuid,text,uuid) to authenticated;

grant select on public.custom_field_definitions,public.custom_field_values to authenticated;

create policy custom_field_definitions_select on public.custom_field_definitions
for select to authenticated
using(private.has_org_permission(array['settings.manage']::text[],organization_id));

create policy custom_field_values_select on public.custom_field_values
for select to authenticated
using(private.can_view_custom_field_record(organization_id,branch_id,entity_type,entity_id));

revoke insert,update,delete on public.custom_field_definitions,public.custom_field_values from public,anon,authenticated;
