-- Private, branch-scoped attachments for ERP records.
-- Metadata is created through guarded RPCs before Storage upload; objects become readable only after finalization.

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values(
 'ms-factory-attachments','ms-factory-attachments',false,20971520,
 array[
  'application/pdf','image/jpeg','image/png','image/webp',
  'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv','text/plain'
 ]
)
on conflict(id) do update set
 public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create table if not exists public.document_attachments(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete restrict,
 branch_id uuid not null references public.branches(id) on delete restrict,
 entity_type text not null check(entity_type in(
  'trade_document','cash_document','cash_transfer','bank_reconciliation',
  'sales_return','purchase_return','sales_delivery','purchase_receipt',
  'production_order','production_receipt','subcontract_job','subcontract_job_receipt',
  'production_rework_order','quality_inspection','journal','hr_employee','financial_budget'
 )),
 entity_id uuid not null,
 storage_bucket text not null default 'ms-factory-attachments' check(storage_bucket='ms-factory-attachments'),
 storage_path text not null unique,
 file_name text not null check(length(trim(file_name)) between 1 and 255),
 mime_type text not null check(mime_type in(
  'application/pdf','image/jpeg','image/png','image/webp',
  'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv','text/plain'
 )),
 file_size bigint not null check(file_size between 1 and 20971520),
 description text check(description is null or length(description)<=500),
 status text not null default 'pending' check(status in('pending','uploaded','deleted')),
 created_by uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default now(),
 uploaded_at timestamptz,
 deleted_by uuid references auth.users(id) on delete set null,
 deleted_at timestamptz,
 constraint document_attachments_status_dates_ck check(
  (status='pending' and uploaded_at is null and deleted_at is null)
  or (status='uploaded' and uploaded_at is not null and deleted_at is null)
  or (status='deleted' and deleted_at is not null)
 )
);

create index if not exists document_attachments_entity_idx
 on public.document_attachments(branch_id,entity_type,entity_id,status,created_at desc);
create index if not exists document_attachments_created_by_idx
 on public.document_attachments(created_by,created_at desc);
create index if not exists document_attachments_organization_idx
 on public.document_attachments(organization_id);
create index if not exists document_attachments_deleted_by_idx
 on public.document_attachments(deleted_by) where deleted_by is not null;
create index if not exists document_attachments_deleted_idx
 on public.document_attachments(status,deleted_at) where status='deleted';

alter table public.document_attachments enable row level security;
revoke all on public.document_attachments from public,anon,authenticated;
grant select on public.document_attachments to authenticated;

create or replace function private.resolve_document_attachment_scope(p_entity_type text,p_entity_id uuid)
returns table(organization_id uuid,branch_id uuid,view_permissions text[],manage_permission text)
language plpgsql
security definer
set search_path=public,private,pg_temp
as $$
begin
 if p_entity_id is null then raise exception 'Attachment entity is required' using errcode='22023'; end if;
 case p_entity_type
  when 'trade_document' then
   return query
   select d.organization_id,d.branch_id,
    case when d.document_type like 'sales%' then
      array['sales.view','sales.create','sales.post','accounting.view','reports.view','treasury.view','treasury.manage']::text[]
     else
      array['purchases.view','purchases.create','purchases.receive','purchases.post','accounting.view','reports.view','treasury.view','treasury.manage']::text[]
    end,
    case when d.document_type like 'sales%' then 'sales.create' else 'purchases.create' end
   from public.documents d
   where d.id=p_entity_id and d.document_type in(
    'sales_invoice','purchase_invoice','sales_order','purchase_order','sales_return','purchase_return'
   );
  when 'cash_document' then
   return query select d.organization_id,d.branch_id,
    array['treasury.view','treasury.manage','reports.view']::text[],'treasury.manage'::text
   from public.cash_documents d where d.id=p_entity_id;
  when 'cash_transfer' then
   return query select d.organization_id,d.branch_id,
    array['treasury.view','treasury.manage']::text[],'treasury.manage'::text
   from public.cash_transfers d where d.id=p_entity_id;
  when 'bank_reconciliation' then
   return query select b.organization_id,b.branch_id,
    array['treasury.view','treasury.manage']::text[],'treasury.manage'::text
   from public.bank_reconciliations r join public.bank_accounts b on b.id=r.bank_account_id
   where r.id=p_entity_id;
  when 'sales_return' then
   return query select r.organization_id,r.branch_id,
    array['sales.view','sales.create','sales.post','reports.view']::text[],'sales.create'::text
   from public.sales_returns r where r.id=p_entity_id;
  when 'purchase_return' then
   return query select r.organization_id,r.branch_id,
    array['purchases.view','purchases.create','purchases.post','reports.view']::text[],'purchases.create'::text
   from public.purchase_returns r where r.id=p_entity_id;
  when 'sales_delivery' then
   return query select d.organization_id,d.branch_id,
    array['sales.view','sales.create','sales.post']::text[],'sales.create'::text
   from public.sales_deliveries d where d.id=p_entity_id;
  when 'purchase_receipt' then
   return query select r.organization_id,r.branch_id,
    array['purchases.view','purchases.create','purchases.receive','purchases.post']::text[],'purchases.receive'::text
   from public.purchase_receipts r where r.id=p_entity_id;
  when 'production_order' then
   return query select o.organization_id,o.branch_id,
    array['production.view','production.manage','reports.view']::text[],'production.manage'::text
   from public.production_orders o where o.id=p_entity_id;
  when 'production_receipt' then
   return query select o.organization_id,o.branch_id,
    array['production.view','production.manage','reports.view']::text[],'production.manage'::text
   from public.production_receipts r join public.production_orders o on o.id=r.production_order_id
   where r.id=p_entity_id;
  when 'subcontract_job' then
   return query select j.organization_id,j.branch_id,
    array['subcontracting.view','subcontracting.manage','reports.view']::text[],'subcontracting.manage'::text
   from public.subcontract_jobs j where j.id=p_entity_id;
  when 'subcontract_job_receipt' then
   return query select j.organization_id,j.branch_id,
    array['subcontracting.view','subcontracting.manage','reports.view']::text[],'subcontracting.manage'::text
   from public.subcontract_job_receipts r join public.subcontract_jobs j on j.id=r.subcontract_job_id
   where r.id=p_entity_id;
  when 'production_rework_order' then
   return query select r.organization_id,r.branch_id,
    array['quality.view']::text[],'quality.rework.manage'::text
   from public.production_rework_orders r where r.id=p_entity_id;
  when 'quality_inspection' then
   return query select q.organization_id,q.branch_id,
    array['quality.view']::text[],'quality.inspect'::text
   from public.quality_inspections q where q.id=p_entity_id;
  when 'journal' then
   return query select j.organization_id,j.branch_id,
    array['accounting.view','reports.view']::text[],'accounting.journal.create'::text
   from public.journals j where j.id=p_entity_id;
  when 'hr_employee' then
   return query select e.organization_id,e.branch_id,
    array['hr.view','hr.manage']::text[],'hr.manage'::text
   from public.hr_employees e where e.id=p_entity_id;
  when 'financial_budget' then
   return query select b.organization_id,b.branch_id,
    array['accounting.view','reports.view','accounting.budget.manage','accounting.budget.approve','accounting.budget.close']::text[],
    'accounting.budget.manage'::text
   from public.financial_budgets b where b.id=p_entity_id;
  else
   raise exception 'Unsupported attachment entity type' using errcode='22023';
 end case;
 if not found then raise exception 'Attachment entity was not found' using errcode='P0002'; end if;
end;
$$;

create or replace function private.can_view_document_attachment(
 p_organization_id uuid,p_branch_id uuid,p_entity_type text,p_entity_id uuid
)
returns boolean
language sql
stable
security definer
set search_path=public,private,pg_temp
as $$
 select exists(
  select 1 from private.resolve_document_attachment_scope(p_entity_type,p_entity_id) s
  where s.organization_id=p_organization_id and s.branch_id=p_branch_id
   and private.has_any_permission(s.view_permissions,s.branch_id)
 );
$$;

create or replace function private.can_manage_document_attachment(
 p_organization_id uuid,p_branch_id uuid,p_entity_type text,p_entity_id uuid
)
returns boolean
language sql
stable
security definer
set search_path=public,private,pg_temp
as $$
 select exists(
  select 1 from private.resolve_document_attachment_scope(p_entity_type,p_entity_id) s
  where s.organization_id=p_organization_id and s.branch_id=p_branch_id
   and private.has_permission(s.manage_permission,s.branch_id)
 );
$$;

create policy document_attachments_select on public.document_attachments
for select to authenticated
using(
 (status='uploaded' and private.can_view_document_attachment(organization_id,branch_id,entity_type,entity_id))
 or (status='pending' and created_by=auth.uid()
   and private.can_manage_document_attachment(organization_id,branch_id,entity_type,entity_id))
 or (status='deleted' and deleted_by=auth.uid())
);

create or replace function private.create_document_attachment_impl(
 p_entity_type text,p_entity_id uuid,p_file_name text,p_mime_type text,p_file_size bigint,p_description text default null
)
returns jsonb
language plpgsql
security definer
set search_path=public,private,pg_temp
as $$
declare
 v_scope record;
 v_id uuid:=gen_random_uuid();
 v_name text;
 v_safe_name text;
 v_path text;
 v_bucket constant text:='ms-factory-attachments';
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if nullif(trim(p_file_name),'') is null or length(trim(p_file_name))>255
  or p_file_size is null or p_file_size<1 or p_file_size>20971520
  or nullif(trim(p_mime_type),'') is null then
  raise exception 'Attachment file name, type or size is invalid' using errcode='22023';
 end if;
 if p_mime_type not in(
  'application/pdf','image/jpeg','image/png','image/webp',
  'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv','text/plain'
 ) then raise exception 'This attachment file type is not allowed' using errcode='22023'; end if;
 if not (
  (p_mime_type='application/pdf' and lower(p_file_name) like '%.pdf')
  or (p_mime_type='image/jpeg' and lower(p_file_name) ~ '\.(jpg|jpeg)$')
  or (p_mime_type='image/png' and lower(p_file_name) like '%.png')
  or (p_mime_type='image/webp' and lower(p_file_name) like '%.webp')
  or (p_mime_type='application/msword' and lower(p_file_name) like '%.doc')
  or (p_mime_type='application/vnd.openxmlformats-officedocument.wordprocessingml.document' and lower(p_file_name) like '%.docx')
  or (p_mime_type='application/vnd.ms-excel' and lower(p_file_name) like '%.xls')
  or (p_mime_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' and lower(p_file_name) like '%.xlsx')
  or (p_mime_type='text/csv' and lower(p_file_name) like '%.csv')
  or (p_mime_type='text/plain' and lower(p_file_name) like '%.txt')
 ) then raise exception 'Attachment extension does not match its file type' using errcode='22023'; end if;
 if p_description is not null and length(p_description)>500 then
  raise exception 'Attachment description is too long' using errcode='22023';
 end if;

 select * into v_scope from private.resolve_document_attachment_scope(p_entity_type,p_entity_id);
 if not private.has_permission(v_scope.manage_permission,v_scope.branch_id) then
  raise exception 'You do not have permission to attach files to this record' using errcode='42501';
 end if;

 v_name:=trim(p_file_name);
 v_safe_name:=left(regexp_replace(v_name,'[^A-Za-z0-9._-]+','_','g'),140);
 if v_safe_name in('','_','.') then v_safe_name:='attachment'; end if;
 v_path:=v_scope.organization_id::text||'/'||v_scope.branch_id::text||'/'||
  p_entity_type||'/'||p_entity_id::text||'/'||v_id::text||'/'||v_safe_name;

 insert into public.document_attachments(
  id,organization_id,branch_id,entity_type,entity_id,storage_bucket,storage_path,
  file_name,mime_type,file_size,description,status,created_by
 ) values(
  v_id,v_scope.organization_id,v_scope.branch_id,p_entity_type,p_entity_id,v_bucket,v_path,
  v_name,p_mime_type,p_file_size,nullif(trim(p_description),''),'pending',auth.uid()
 );

 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_scope.organization_id,v_scope.branch_id,auth.uid(),'document_attachment.created','document_attachments',v_id,
  jsonb_build_object('entity_type',p_entity_type,'entity_id',p_entity_id,'file_name',v_name,'mime_type',p_mime_type,'file_size',p_file_size));

 return jsonb_build_object('attachment_id',v_id,'bucket_id',v_bucket,'storage_path',v_path);
end;
$$;

create or replace function private.finalize_document_attachment_impl(p_attachment_id uuid)
returns void
language plpgsql
security definer
set search_path=public,private,pg_temp
as $$
declare a public.document_attachments%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into a from public.document_attachments where id=p_attachment_id for update;
 if not found then raise exception 'Attachment record not found' using errcode='P0002'; end if;
 if a.status<>'pending' then raise exception 'Only pending attachments can be finalized' using errcode='22023'; end if;
 if not private.can_manage_document_attachment(a.organization_id,a.branch_id,a.entity_type,a.entity_id) then
  raise exception 'You do not have permission to finalize this attachment' using errcode='42501';
 end if;
 if not exists(select 1 from storage.objects o where o.bucket_id=a.storage_bucket and o.name=a.storage_path) then
  raise exception 'Uploaded file was not found in private storage' using errcode='P0002';
 end if;
 update public.document_attachments set status='uploaded',uploaded_at=now() where id=a.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(a.organization_id,a.branch_id,auth.uid(),'document_attachment.uploaded','document_attachments',a.id,
  jsonb_build_object('file_name',a.file_name,'storage_path',a.storage_path));
end;
$$;

create or replace function private.delete_document_attachment_impl(p_attachment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path=public,private,pg_temp
as $$
declare a public.document_attachments%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into a from public.document_attachments where id=p_attachment_id for update;
 if not found then raise exception 'Attachment record not found' using errcode='P0002'; end if;
 if a.status='deleted' then
  return jsonb_build_object('bucket_id',a.storage_bucket,'storage_path',a.storage_path,'status','deleted');
 end if;
 if a.created_by is distinct from auth.uid()
  and not private.can_manage_document_attachment(a.organization_id,a.branch_id,a.entity_type,a.entity_id) then
  raise exception 'You do not have permission to delete this attachment' using errcode='42501';
 end if;
 update public.document_attachments set status='deleted',deleted_by=auth.uid(),deleted_at=now() where id=a.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(a.organization_id,a.branch_id,auth.uid(),'document_attachment.deleted','document_attachments',a.id,
  jsonb_build_object('status',a.status,'file_name',a.file_name),
  jsonb_build_object('status','deleted','deleted_by',auth.uid()));
 return jsonb_build_object('bucket_id',a.storage_bucket,'storage_path',a.storage_path,'status','deleted');
end;
$$;

revoke all on function private.resolve_document_attachment_scope(text,uuid) from public,anon,authenticated;
revoke all on function private.create_document_attachment_impl(text,uuid,text,text,bigint,text) from public,anon;
revoke all on function private.finalize_document_attachment_impl(uuid) from public,anon;
revoke all on function private.delete_document_attachment_impl(uuid) from public,anon;
revoke all on function private.can_view_document_attachment(uuid,uuid,text,uuid) from public,anon;
revoke all on function private.can_manage_document_attachment(uuid,uuid,text,uuid) from public,anon;
grant execute on function private.create_document_attachment_impl(text,uuid,text,text,bigint,text),
 private.finalize_document_attachment_impl(uuid),private.delete_document_attachment_impl(uuid),
 private.can_view_document_attachment(uuid,uuid,text,uuid),private.can_manage_document_attachment(uuid,uuid,text,uuid)
to authenticated;

create or replace function public.create_document_attachment(
 p_entity_type text,p_entity_id uuid,p_file_name text,p_mime_type text,p_file_size bigint,p_description text default null
)
returns jsonb language sql security invoker set search_path=public,private,pg_temp
as $$ select private.create_document_attachment_impl(p_entity_type,p_entity_id,p_file_name,p_mime_type,p_file_size,p_description); $$;

create or replace function public.finalize_document_attachment(p_attachment_id uuid)
returns void language sql security invoker set search_path=public,private,pg_temp
as $$ select private.finalize_document_attachment_impl(p_attachment_id); $$;

create or replace function public.delete_document_attachment(p_attachment_id uuid)
returns jsonb language sql security invoker set search_path=public,private,pg_temp
as $$ select private.delete_document_attachment_impl(p_attachment_id); $$;

revoke all on function public.create_document_attachment(text,uuid,text,text,bigint,text),
 public.finalize_document_attachment(uuid),public.delete_document_attachment(uuid) from public,anon;
grant execute on function public.create_document_attachment(text,uuid,text,text,bigint,text),
 public.finalize_document_attachment(uuid),public.delete_document_attachment(uuid) to authenticated;

drop policy if exists ms_factory_attachments_select on storage.objects;
drop policy if exists ms_factory_attachments_insert on storage.objects;
drop policy if exists ms_factory_attachments_delete on storage.objects;

create policy ms_factory_attachments_select on storage.objects
for select to authenticated
using(
 bucket_id='ms-factory-attachments'
 and exists(
  select 1 from public.document_attachments a
  where a.storage_bucket=objects.bucket_id and a.storage_path=objects.name and a.status='uploaded'
   and private.can_view_document_attachment(a.organization_id,a.branch_id,a.entity_type,a.entity_id)
 )
);

create policy ms_factory_attachments_insert on storage.objects
for insert to authenticated
with check(
 bucket_id='ms-factory-attachments'
 and exists(
  select 1 from public.document_attachments a
  where a.storage_bucket=objects.bucket_id and a.storage_path=objects.name and a.status='pending'
   and a.created_by=auth.uid()
   and private.can_manage_document_attachment(a.organization_id,a.branch_id,a.entity_type,a.entity_id)
 )
);

create policy ms_factory_attachments_delete on storage.objects
for delete to authenticated
using(
 bucket_id='ms-factory-attachments'
 and exists(
  select 1 from public.document_attachments a
  where a.storage_bucket=objects.bucket_id and a.storage_path=objects.name
   and a.status='deleted' and a.deleted_by=auth.uid()
 )
);
