-- QA-only attachment authorization, private storage and lifecycle regression. Entire test rolls back.
begin;
do $qa$
declare
 v_user uuid;v_org uuid;v_branch uuid;v_document uuid;v_role uuid;v_permission uuid;
 v_meta jsonb;v_pending jsonb;v_id uuid;v_pending_id uuid;v_path text;v_pending_path text;
 v_access jsonb;v_count integer;v_deleted jsonb;v_candidate record;v_scope record;
begin
 select ur.user_id into v_user
 from public.user_roles ur join public.roles r on r.id=ur.role_id
 where r.code='super_admin' limit 1;
 if v_user is null then raise exception 'QA super_admin user is required'; end if;
 perform set_config('request.jwt.claim.sub',v_user::text,true);

 select d.id,d.organization_id,d.branch_id into v_document,v_org,v_branch
 from public.documents d
 where d.document_type='sales_invoice'
   and exists(select 1 from public.user_branch_access uba where uba.user_id=v_user and uba.branch_id=d.branch_id)
 order by d.created_at desc limit 1;
 if v_document is null then raise exception 'QA sales invoice document is required'; end if;

 v_access:=public.get_document_attachment_access('trade_document',v_document);
 if not coalesce((v_access->>'can_view')::boolean,false)
   or not coalesce((v_access->>'can_manage')::boolean,false) then
  raise exception 'Super admin must view and manage attachments: %',v_access;
 end if;

 -- Resolve every supported entity type that currently has a QA record.
 for v_candidate in
  select * from (
   (select 'trade_document'::text entity_type,id from public.documents where document_type in('sales_invoice','purchase_invoice','sales_order','purchase_order','sales_return','purchase_return') limit 1)
   union all (select 'cash_document',id from public.cash_documents limit 1)
   union all (select 'cash_transfer',id from public.cash_transfers limit 1)
   union all (select 'bank_reconciliation',id from public.bank_reconciliations limit 1)
   union all (select 'sales_return',id from public.sales_returns limit 1)
   union all (select 'purchase_return',id from public.purchase_returns limit 1)
   union all (select 'sales_delivery',id from public.sales_deliveries limit 1)
   union all (select 'purchase_receipt',id from public.purchase_receipts limit 1)
   union all (select 'production_order',id from public.production_orders limit 1)
   union all (select 'production_receipt',id from public.production_receipts limit 1)
   union all (select 'subcontract_job',id from public.subcontract_jobs limit 1)
   union all (select 'subcontract_job_receipt',id from public.subcontract_job_receipts limit 1)
   union all (select 'production_rework_order',id from public.production_rework_orders limit 1)
   union all (select 'quality_inspection',id from public.quality_inspections limit 1)
   union all (select 'journal',id from public.journals limit 1)
   union all (select 'hr_employee',id from public.hr_employees limit 1)
   union all (select 'financial_budget',id from public.financial_budgets limit 1)
  ) supported_entities
 loop
  select * into v_scope from private.resolve_document_attachment_scope(v_candidate.entity_type,v_candidate.id);
  if not found then raise exception 'Attachment scope resolution failed for %',v_candidate.entity_type; end if;
 end loop;

 begin
  perform public.create_document_attachment('trade_document',v_document,'payload.exe','application/x-msdownload',1024,null);
  raise exception 'Unsupported attachment MIME type was accepted';
 exception when sqlstate '22023' then null;
 end;
 begin
  perform public.create_document_attachment('trade_document',v_document,'too-large.pdf','application/pdf',20971521,null);
  raise exception 'Oversized attachment was accepted';
 exception when sqlstate '22023' then null;
 end;

 v_meta:=public.create_document_attachment('trade_document',v_document,'qa-contract.pdf','application/pdf',1024,'QA attachment');
 v_id:=(v_meta->>'attachment_id')::uuid;v_path:=v_meta->>'storage_path';
 if not exists(select 1 from public.document_attachments where id=v_id and status='pending'
   and branch_id=v_branch and organization_id=v_org and storage_path=v_path) then
  raise exception 'Attachment metadata was not created in pending state';
 end if;

 begin
  perform public.finalize_document_attachment(v_id);
  raise exception 'Finalize unexpectedly succeeded without a stored object';
 exception when sqlstate 'P0002' then null;
 end;

 insert into storage.objects(bucket_id,name,owner,owner_id,metadata)
 values('ms-factory-attachments',v_path,v_user,v_user::text,jsonb_build_object('mimetype','application/pdf','size',1024));

 perform public.finalize_document_attachment(v_id);
 if not exists(select 1 from public.document_attachments where id=v_id and status='uploaded' and uploaded_at is not null) then
  raise exception 'Uploaded attachment did not finalize';
 end if;

 v_pending:=public.create_document_attachment('trade_document',v_document,'qa-pending.pdf','application/pdf',2048,null);
 v_pending_id:=(v_pending->>'attachment_id')::uuid;v_pending_path:=v_pending->>'storage_path';

 -- Replace the super-admin assignment with a true read-only sales role; clear saved module overrides.
 insert into public.roles(code,name_ar,name_en)
 values('qa_attachment_sales_viewer','قارئ مبيعات QA','QA Sales Viewer')
 on conflict(code) do nothing;
 select id into v_role from public.roles where code='qa_attachment_sales_viewer';
 select id into v_permission from public.permissions where code='sales.view';
 insert into public.role_permissions(role_id,permission_id) values(v_role,v_permission) on conflict do nothing;
 delete from public.user_roles where user_id=v_user;
 insert into public.user_roles(user_id,role_id) values(v_user,v_role);
 delete from public.user_module_access where user_id=v_user and module_code in('sales','trading');

 v_access:=public.get_document_attachment_access('trade_document',v_document);
 if not coalesce((v_access->>'can_view')::boolean,false)
   or coalesce((v_access->>'can_manage')::boolean,true) then
  raise exception 'Read-only sales role attachment permissions are incorrect: %',v_access;
 end if;

 perform set_config('qa.attachment_id',v_id::text,true);
 perform set_config('qa.attachment_path',v_path,true);
 perform set_config('qa.pending_id',v_pending_id::text,true);
 perform set_config('qa.pending_path',v_pending_path,true);
 perform set_config('qa.document_id',v_document::text,true);
 perform set_config('qa.user_id',v_user::text,true);
end
$qa$;

set local role authenticated;
do $qa$
declare v_id uuid;v_pending_id uuid;v_path text;v_pending_path text;v_document uuid;v_user uuid;v_count integer;v_access jsonb;
begin
 v_id:=current_setting('qa.attachment_id')::uuid;
 v_pending_id:=current_setting('qa.pending_id')::uuid;
 v_path:=current_setting('qa.attachment_path');
 v_pending_path:=current_setting('qa.pending_path');
 v_document:=current_setting('qa.document_id')::uuid;
 v_user:=current_setting('qa.user_id')::uuid;

 select count(*) into v_count from public.document_attachments where id=v_id and status='uploaded';
 if v_count<>1 then raise exception 'Read-only role cannot read uploaded attachment metadata'; end if;
 select count(*) into v_count from storage.objects where bucket_id='ms-factory-attachments' and name=v_path;
 if v_count<>1 then raise exception 'Read-only role cannot download an authorized attachment'; end if;

 select public.get_document_attachment_access('trade_document',v_document) into v_access;
 if not coalesce((v_access->>'can_view')::boolean,false) or coalesce((v_access->>'can_manage')::boolean,true) then
  raise exception 'Read-only access RPC returned an incorrect permission matrix: %',v_access;
 end if;

 begin
  perform public.create_document_attachment('trade_document',v_document,'forbidden.pdf','application/pdf',1024,null);
  raise exception 'Read-only role unexpectedly created an attachment';
 exception when insufficient_privilege then null;
 end;
 begin
  perform public.finalize_document_attachment(v_pending_id);
  raise exception 'Read-only role unexpectedly finalized a pending attachment';
 exception when insufficient_privilege then null;
 end;

 begin
  insert into storage.objects(bucket_id,name,owner,owner_id,metadata)
  values('ms-factory-attachments',v_pending_path,v_user,v_user::text,jsonb_build_object('mimetype','application/pdf','size',2048));
  raise exception 'Read-only role unexpectedly uploaded a file';
 exception when insufficient_privilege then null;
 end;

 v_access:=public.delete_document_attachment(v_id);
 if v_access->>'status'<>'deleted' then raise exception 'Attachment delete RPC did not soft-delete metadata'; end if;
 select count(*) into v_count from storage.objects where bucket_id='ms-factory-attachments' and name=v_path;
 if v_count<>0 then raise exception 'Soft-deleted attachment remained readable from private storage'; end if;
 if not exists(select 1 from pg_policies where schemaname='storage' and tablename='objects'
   and policyname='ms_factory_attachments_delete' and qual like '%deleted_by%') then
  raise exception 'Storage delete policy is not scoped to the actor who soft-deleted the attachment';
 end if;

 perform public.delete_document_attachment(v_pending_id);
 raise notice 'Attachment QA passed: private branch-scoped metadata, upload finalization, read-only view, denied upload/finalize, soft-delete and storage cleanup.';
end
$qa$;
reset role;
rollback;
