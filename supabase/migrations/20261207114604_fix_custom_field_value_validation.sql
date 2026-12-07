create or replace function private.save_custom_field_values_impl(p_entity_type text,p_entity_id uuid,p_values jsonb)
returns integer language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare s record;v_can_manage boolean;v_item jsonb;d public.custom_field_definitions%rowtype;
 v_value jsonb;v_found boolean;v_count integer:=0;v_total integer;v_distinct integer;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_values is null or jsonb_typeof(p_values)<>'array' or jsonb_array_length(p_values)>100 then
  raise exception 'Custom field values must be a JSON array with at most 100 entries' using errcode='22023';
 end if;
 select * into s from private.resolve_custom_field_scope(p_entity_type,p_entity_id);
 if s.branch_id is null then v_can_manage:=private.has_org_permission(array[s.manage_permission]::text[],s.organization_id);
 else v_can_manage:=private.has_permission(s.manage_permission,s.branch_id); end if;
 if not v_can_manage then raise exception 'You do not have permission to edit custom fields for this record' using errcode='42501'; end if;

 select count(*),count(distinct x.item->>'field_id') into v_total,v_distinct
 from jsonb_array_elements(p_values) x(item);
 if v_total<>v_distinct then raise exception 'Custom field values contain duplicate field identifiers' using errcode='22023'; end if;

 for v_item in select value from jsonb_array_elements(p_values) loop
  if nullif(v_item->>'field_id','') is null then raise exception 'Each custom field value requires a field identifier' using errcode='22023'; end if;
  if not exists(select 1 from public.custom_field_definitions defs
   where defs.id=(v_item->>'field_id')::uuid and defs.organization_id=s.organization_id
    and defs.entity_type=p_entity_type and defs.is_active) then
   raise exception 'Custom field does not belong to this record type or is inactive' using errcode='42501';
  end if;
 end loop;

 for d in select * from public.custom_field_definitions
  where organization_id=s.organization_id and entity_type=p_entity_type and is_active
  order by sort_order,created_at,field_key
 loop
  select x.item->'value' into v_value from jsonb_array_elements(p_values) x(item)
   where x.item->>'field_id'=d.id::text;
  v_found:=found;
  if not v_found then
   if d.is_required then raise exception 'Required custom field is missing: %',d.field_key using errcode='23514'; end if;
   continue;
  end if;
  if v_value is null or v_value='null'::jsonb or (d.field_type='text' and nullif(trim(v_value#>>'{}'),'') is null) then
   if d.is_required then raise exception 'Required custom field is empty: %',d.field_key using errcode='23514'; end if;
   delete from public.custom_field_values where field_id=d.id and entity_id=p_entity_id;
   v_count:=v_count+1;
   continue;
  end if;
  perform private.assert_custom_field_value(d.field_type,v_value,d.options);
  insert into public.custom_field_values(organization_id,branch_id,entity_type,entity_id,field_id,value,created_by,updated_by)
  values(s.organization_id,s.branch_id,p_entity_type,p_entity_id,d.id,v_value,auth.uid(),auth.uid())
  on conflict(field_id,entity_id) do update set value=excluded.value,updated_by=auth.uid(),updated_at=now();
  v_count:=v_count+1;
 end loop;

 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(s.organization_id,s.branch_id,auth.uid(),'custom_fields.values_saved',p_entity_type,p_entity_id,
  jsonb_build_object('field_count',v_count));
 return v_count;
end;
$$;