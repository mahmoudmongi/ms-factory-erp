create or replace function private.get_document_attachment_access_impl(p_entity_type text,p_entity_id uuid)
returns jsonb
language plpgsql
security definer
set search_path=public,private,pg_temp
as $$
declare s record;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into s from private.resolve_document_attachment_scope(p_entity_type,p_entity_id);
 return jsonb_build_object(
  'can_view',private.has_any_permission(s.view_permissions,s.branch_id),
  'can_manage',private.has_permission(s.manage_permission,s.branch_id)
 );
end;
$$;

revoke all on function private.get_document_attachment_access_impl(text,uuid) from public,anon;
grant execute on function private.get_document_attachment_access_impl(text,uuid) to authenticated;

create or replace function public.get_document_attachment_access(p_entity_type text,p_entity_id uuid)
returns jsonb language sql security invoker set search_path=public,private,pg_temp
as $$ select private.get_document_attachment_access_impl(p_entity_type,p_entity_id); $$;

revoke all on function public.get_document_attachment_access(text,uuid) from public,anon;
grant execute on function public.get_document_attachment_access(text,uuid) to authenticated;
