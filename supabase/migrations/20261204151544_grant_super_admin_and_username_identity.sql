
alter table public.profiles add column if not exists username text;
create unique index if not exists profiles_username_lower_uidx on public.profiles (lower(username)) where username is not null;
alter table public.profiles add constraint profiles_username_format_check
 check (username is null or username ~ '^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$');
insert into public.roles(code,name_ar,name_en)
values('super_admin','مدير عام (Super Admin)','Super Administrator')
on conflict(code) do update set name_ar=excluded.name_ar,name_en=excluded.name_en;
insert into public.role_permissions(role_id,permission_id)
select r.id,p.id from public.roles r cross join public.permissions p
where r.code='super_admin'
on conflict do nothing;
delete from public.user_roles
where user_id='bb66d16a-a0b4-4504-b63a-d1f3d62e589b'
and role_id in (select id from public.roles where code='admin');
insert into public.user_roles(user_id,role_id)
select 'bb66d16a-a0b4-4504-b63a-d1f3d62e589b',id from public.roles where code='super_admin'
on conflict do nothing;
update public.profiles set username='mahmoud'
where id='bb66d16a-a0b4-4504-b63a-d1f3d62e589b' and username is null;
insert into public.user_module_access(user_id,branch_id,module_code,access_level)
select 'bb66d16a-a0b4-4504-b63a-d1f3d62e589b',null,m,'write'
from unnest(array['dashboard','sales','purchases','parties','products','warehouses','inventory','production','subcontracting','accounting','treasury','reports','users','settings']) m
where not exists(select 1 from public.user_module_access a where a.user_id='bb66d16a-a0b4-4504-b63a-d1f3d62e589b' and a.branch_id is null and a.module_code=m);
