create index if not exists document_attachments_organization_idx
 on public.document_attachments(organization_id);
create index if not exists document_attachments_deleted_by_idx
 on public.document_attachments(deleted_by) where deleted_by is not null;
