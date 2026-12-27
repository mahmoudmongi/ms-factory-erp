-- Reports had a single `reports.view` code, so "may I read this report" and "may I take it out
-- of the system" were the same decision. Split the export/print side out as its own action.
-- Existing roles that can read reports keep exporting, so nothing changes until the owner
-- narrows someone in Users → Permissions.
insert into public.permissions(code, description_ar, description_en)
values ('reports.export', 'تصدير وطباعة التقارير', 'Export and print reports')
on conflict (code) do nothing;

insert into public.role_permissions(role_id, permission_id)
select rp.role_id, export_permission.id
from public.role_permissions rp
join public.permissions view_permission on view_permission.id = rp.permission_id
cross join (select id from public.permissions where code = 'reports.export') as export_permission
where view_permission.code = 'reports.view'
on conflict do nothing;
