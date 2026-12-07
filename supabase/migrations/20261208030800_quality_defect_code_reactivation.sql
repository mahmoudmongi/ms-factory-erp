create or replace function private.create_quality_defect_code_impl(p_organization_id uuid,p_code text,p_name_ar text,p_name_en text,p_category text,p_severity text)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_id uuid;v_active boolean;v_code text:=upper(trim(p_code));
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_org_permission(array['production.manage','subcontracting.manage'],p_organization_id) then raise exception 'Permission denied' using errcode='42501'; end if;
 if nullif(trim(p_code),'') is null or nullif(trim(p_name_ar),'') is null or nullif(trim(p_name_en),'') is null or p_category not in('fabric','cutting','sewing','measurement','color','printing','finishing','other') or p_severity not in('low','medium','high','critical') then raise exception 'Defect code details are invalid' using errcode='22023'; end if;
 select id,is_active into v_id,v_active from public.quality_defect_codes where organization_id=p_organization_id and code=v_code for update;
 if found then
  if v_active then raise exception 'Defect code already exists and is active' using errcode='23505'; end if;
  update public.quality_defect_codes set is_active=true where id=v_id;
  insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data) values(p_organization_id,auth.uid(),'quality.defect_code.reactivated','quality_defect_codes',v_id,jsonb_build_object('is_active',false),jsonb_build_object('is_active',true));
  return v_id;
 end if;
 insert into public.quality_defect_codes(organization_id,code,name_ar,name_en,category,default_severity) values(p_organization_id,v_code,trim(p_name_ar),trim(p_name_en),p_category,p_severity) returning id into v_id;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,after_data) values(p_organization_id,auth.uid(),'quality.defect_code.created','quality_defect_codes',v_id,jsonb_build_object('code',v_code,'category',p_category,'default_severity',p_severity));
 return v_id;
end $$;