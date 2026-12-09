create or replace function private.create_quality_defect_code_impl(p_organization_id uuid,p_code text,p_name_ar text,p_name_en text,p_category text,p_severity text)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_org_permission(array['production.manage','subcontracting.manage'],p_organization_id) then raise exception 'Permission denied' using errcode='42501'; end if;
 if nullif(trim(p_code),'') is null or nullif(trim(p_name_ar),'') is null or nullif(trim(p_name_en),'') is null or p_category not in('fabric','cutting','sewing','measurement','color','printing','finishing','other') or p_severity not in('low','medium','high','critical') then raise exception 'Defect code details are invalid' using errcode='22023'; end if;
 insert into public.quality_defect_codes(organization_id,code,name_ar,name_en,category,default_severity) values(p_organization_id,upper(trim(p_code)),trim(p_name_ar),trim(p_name_en),p_category,p_severity) returning id into v_id;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,after_data) values(p_organization_id,auth.uid(),'quality.defect_code.created','quality_defect_codes',v_id,jsonb_build_object('code',upper(trim(p_code)),'category',p_category,'default_severity',p_severity));
 return v_id;
end $$;
create or replace function public.create_quality_defect_code(p_organization_id uuid,p_code text,p_name_ar text,p_name_en text,p_category text,p_severity text)
returns uuid language sql set search_path=public,private,pg_temp as $$ select private.create_quality_defect_code_impl(p_organization_id,p_code,p_name_ar,p_name_en,p_category,p_severity); $$;
create or replace function private.deactivate_quality_defect_code_impl(p_defect_code_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare d public.quality_defect_codes%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into d from public.quality_defect_codes where id=p_defect_code_id for update;
 if not found then raise exception 'Defect code not found' using errcode='P0002'; end if;
 if not private.has_org_permission(array['production.manage','subcontracting.manage'],d.organization_id) then raise exception 'Permission denied' using errcode='42501'; end if;
 update public.quality_defect_codes set is_active=false where id=p_defect_code_id;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data) values(d.organization_id,auth.uid(),'quality.defect_code.deactivated','quality_defect_codes',p_defect_code_id,jsonb_build_object('is_active',true),jsonb_build_object('is_active',false));
end $$;
create or replace function public.deactivate_quality_defect_code(p_defect_code_id uuid)
returns void language sql set search_path=public,private,pg_temp as $$ select private.deactivate_quality_defect_code_impl(p_defect_code_id); $$;
revoke all on function private.create_quality_defect_code_impl(uuid,text,text,text,text,text),private.deactivate_quality_defect_code_impl(uuid) from public,anon,authenticated;
grant execute on function private.create_quality_defect_code_impl(uuid,text,text,text,text,text),private.deactivate_quality_defect_code_impl(uuid) to authenticated;
revoke all on function public.create_quality_defect_code(uuid,text,text,text,text,text),public.deactivate_quality_defect_code(uuid) from public,anon;
grant execute on function public.create_quality_defect_code(uuid,text,text,text,text,text),public.deactivate_quality_defect_code(uuid) to authenticated;