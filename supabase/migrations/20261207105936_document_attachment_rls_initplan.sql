-- Avoid per-row auth.uid() re-evaluation in attachment RLS predicates.
drop policy if exists document_attachments_select on public.document_attachments;
create policy document_attachments_select on public.document_attachments
for select to authenticated
using(
 (status='uploaded' and private.can_view_document_attachment(organization_id,branch_id,entity_type,entity_id))
 or (status='pending' and created_by=(select auth.uid())
   and private.can_manage_document_attachment(organization_id,branch_id,entity_type,entity_id))
 or (status='deleted' and deleted_by=(select auth.uid()))
);

drop policy if exists ms_factory_attachments_insert on storage.objects;
create policy ms_factory_attachments_insert on storage.objects
for insert to authenticated
with check(
 bucket_id='ms-factory-attachments'
 and exists(
  select 1 from public.document_attachments a
  where a.storage_bucket=objects.bucket_id and a.storage_path=objects.name and a.status='pending'
   and a.created_by=(select auth.uid())
   and private.can_manage_document_attachment(a.organization_id,a.branch_id,a.entity_type,a.entity_id)
 )
);

drop policy if exists ms_factory_attachments_delete on storage.objects;
create policy ms_factory_attachments_delete on storage.objects
for delete to authenticated
using(
 bucket_id='ms-factory-attachments'
 and exists(
  select 1 from public.document_attachments a
  where a.storage_bucket=objects.bucket_id and a.storage_path=objects.name
   and a.status='deleted' and a.deleted_by=(select auth.uid())
 )
);
