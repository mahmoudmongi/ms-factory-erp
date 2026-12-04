-- Company branding storage and organization logo reference. Prepared, not applied.
alter table public.organizations add column if not exists logo_path text;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('ms-factory-branding','ms-factory-branding',true,2097152,array['image/png','image/jpeg','image/webp'])
on conflict(id) do update set public=true,file_size_limit=2097152,allowed_mime_types=array['image/png','image/jpeg','image/webp'];

drop policy if exists ms_factory_branding_public_read on storage.objects;
create policy ms_factory_branding_public_read on storage.objects for select to public
using(bucket_id='ms-factory-branding');

drop policy if exists ms_factory_branding_admin_insert on storage.objects;
create policy ms_factory_branding_admin_insert on storage.objects for insert to authenticated
with check(
 bucket_id='ms-factory-branding'
 and exists(select 1 from public.branches b
  where b.organization_id::text=(storage.foldername(name))[1]
  and private.has_permission('settings.manage',b.id))
);

drop policy if exists ms_factory_branding_admin_update on storage.objects;
create policy ms_factory_branding_admin_update on storage.objects for update to authenticated
using(
 bucket_id='ms-factory-branding'
 and exists(select 1 from public.branches b
  where b.organization_id::text=(storage.foldername(name))[1]
  and private.has_permission('settings.manage',b.id))
)
with check(
 bucket_id='ms-factory-branding'
 and exists(select 1 from public.branches b
  where b.organization_id::text=(storage.foldername(name))[1]
  and private.has_permission('settings.manage',b.id))
);

drop policy if exists ms_factory_branding_admin_delete on storage.objects;
create policy ms_factory_branding_admin_delete on storage.objects for delete to authenticated
using(
 bucket_id='ms-factory-branding'
 and exists(select 1 from public.branches b
  where b.organization_id::text=(storage.foldername(name))[1]
  and private.has_permission('settings.manage',b.id))
);
