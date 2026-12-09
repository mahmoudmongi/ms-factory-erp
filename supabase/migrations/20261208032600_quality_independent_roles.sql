insert into public.permissions(code,description_ar,description_en) values
 ('quality.view','عرض فحوصات الجودة وإعادة التشغيل','View quality inspections and rework'),
 ('quality.inspect','إنشاء فحوصات الجودة وتسجيل العيوب','Create quality inspections and record defects'),
 ('quality.approve','اعتماد نتائج فحوصات الجودة','Approve quality inspection dispositions'),
 ('quality.rework.manage','إدارة خامات وتكاليف إعادة التشغيل','Manage rework materials and costs'),
 ('quality.catalog.manage','إدارة دليل أسباب العيوب','Manage the defect code catalog')
on conflict(code) do update set description_ar=excluded.description_ar,description_en=excluded.description_en;

insert into public.roles(code,name_ar,name_en) values
 ('quality_inspector','مفتش جودة','Quality Inspector'),
 ('quality_supervisor','مشرف جودة','Quality Supervisor'),
 ('quality_manager','مدير جودة','Quality Manager')
on conflict(code) do update set name_ar=excluded.name_ar,name_en=excluded.name_en;

insert into public.role_permissions(role_id,permission_id)
select r.id,p.id
from public.roles r cross join public.permissions p
where
 (r.code in ('production','subcontract_manager','admin','super_admin','quality_inspector','quality_supervisor','quality_manager')
  and p.code='quality.view')
 or (r.code in ('admin','super_admin','quality_inspector','quality_supervisor','quality_manager')
  and p.code='quality.inspect')
 or (r.code in ('admin','super_admin','quality_supervisor','quality_manager')
  and p.code='quality.approve')
 or (r.code in ('admin','super_admin','quality_supervisor','quality_manager')
  and p.code='quality.rework.manage')
 or (r.code in ('admin','super_admin','quality_inspector','quality_supervisor','quality_manager')
  and p.code='quality.catalog.manage')
 or (r.code in ('quality_inspector','quality_supervisor','quality_manager') and p.code in
  ('production.view','subcontracting.view','products.view','warehouses.view','inventory.view'))
on conflict do nothing;

alter table public.user_module_access drop constraint if exists user_module_access_module_code_check;
alter table public.user_module_access add constraint user_module_access_module_code_check
 check (module_code in ('dashboard','sales','purchases','parties','products','warehouses','inventory','production','subcontracting','accounting','treasury','reports','users','settings','hr','quality'));

CREATE OR REPLACE FUNCTION private.get_my_module_access_impl(p_branch_id uuid)
 RETURNS TABLE(module_code text, access_level text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_module text; v_level text; v_override text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.is_active) then raise exception 'User is inactive' using errcode='42501'; end if;
 if not exists(select 1 from public.user_branch_access a where a.user_id=auth.uid() and a.branch_id=p_branch_id) then raise exception 'Branch access is not assigned' using errcode='42501'; end if;
 foreach v_module in array array['dashboard','sales','purchases','parties','products','warehouses','inventory','production','subcontracting','accounting','treasury','reports','users','settings','hr','quality'] loop
  v_override:=null;
  select a.access_level into v_override from public.user_module_access a
  where a.user_id=auth.uid() and a.module_code=v_module and (a.branch_id=p_branch_id or a.branch_id is null)
  order by (a.branch_id is not null) desc limit 1;
  if v_override is not null then v_level:=v_override;
  else
   select case when count(*)=0 then 'none'
    when bool_or(pe.code<>v_module||'.view') then 'write' else 'read' end
   into v_level
   from public.user_roles ur join public.role_permissions rp on rp.role_id=ur.role_id
   join public.permissions pe on pe.id=rp.permission_id
   where ur.user_id=auth.uid() and split_part(pe.code,'.',1)=v_module;
  end if;
  if v_level<>'none' then module_code:=v_module; access_level:=v_level; return next; end if;
 end loop;
end;
$function$;
grant execute on function private.get_my_module_access_impl(uuid) to authenticated;
