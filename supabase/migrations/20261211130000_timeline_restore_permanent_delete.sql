-- Timeline operations: restore cancelled vouchers/invoices/transfers to draft,
-- and permanently delete an operation together with every effect it created
-- (allocations, returns, stock movements, journals and their reversals).

create or replace function private.restore_cancelled_cash_document_impl(p_cash_document_id uuid)
returns void language plpgsql security definer set search_path='' as $function$
declare v_doc public.cash_documents%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Cash voucher not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',v_doc.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if v_doc.status<>'cancelled' then raise exception 'Only cancelled vouchers can be restored' using errcode='22023'; end if;
 if v_doc.journal_id is not null then raise exception 'This voucher has posting effects and cannot be restored as a draft' using errcode='22023'; end if;
 update public.cash_documents set status='draft' where id=v_doc.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.restored','cash_documents',v_doc.id,
  jsonb_build_object('status','cancelled'),jsonb_build_object('status','draft'));
end;$function$;

create or replace function private.restore_cancelled_sales_invoice_draft_impl(p_invoice_id uuid)
returns void language plpgsql security definer set search_path='' as $function$
declare v_doc public.documents%rowtype; v_meta public.sales_invoices%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.documents where id=p_invoice_id and document_type='sales_invoice' for update;
 if not found then raise exception 'Sales invoice not found' using errcode='P0002'; end if;
 if v_doc.status<>'cancelled' then raise exception 'Only cancelled sales invoice drafts can be restored' using errcode='22023'; end if;
 if not private.has_permission('sales.create',v_doc.branch_id) then
  raise exception 'You do not have permission to restore sales invoice drafts in this branch' using errcode='42501';
 end if;
 select * into v_meta from public.sales_invoices where document_id=p_invoice_id for update;
 if not found then raise exception 'Sales invoice metadata is missing' using errcode='23514'; end if;
 if v_meta.journal_id is not null or v_meta.posted_at is not null
    or exists(select 1 from public.stock_movements sm where sm.source_document_id=p_invoice_id) then
  raise exception 'This invoice has posting effects and cannot be restored as a draft' using errcode='22023';
 end if;
 update public.documents set status='draft' where id=p_invoice_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'sales_invoice.draft_restored','documents',p_invoice_id,
 jsonb_build_object('status','cancelled'),jsonb_build_object('status','draft'));
end;$function$;

create or replace function private.restore_cancelled_cash_transfer_impl(p_transfer_id uuid)
returns void language plpgsql security definer set search_path='' as $function$
declare v_tr public.cash_transfers%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_tr from public.cash_transfers where id=p_transfer_id for update;
 if not found then raise exception 'Cash transfer not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',v_tr.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if v_tr.status<>'cancelled' then raise exception 'Only cancelled transfers can be restored' using errcode='22023'; end if;
 if v_tr.journal_id is not null then raise exception 'This transfer has posting effects and cannot be restored as a draft' using errcode='22023'; end if;
 update public.cash_transfers set status='draft' where id=v_tr.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_tr.organization_id,v_tr.branch_id,auth.uid(),'treasury.transfer.restored','cash_transfers',v_tr.id,
  jsonb_build_object('status','cancelled'),jsonb_build_object('status','draft'));
end;$function$;

create or replace function public.restore_cancelled_cash_document(p_cash_document_id uuid)
returns void language sql set search_path='public','private','pg_temp' as $function$
 select private.restore_cancelled_cash_document_impl($1); $function$;
create or replace function public.restore_cancelled_sales_invoice_draft(p_invoice_id uuid)
returns void language sql set search_path='public','private','pg_temp' as $function$
 select private.restore_cancelled_sales_invoice_draft_impl($1); $function$;
create or replace function public.restore_cancelled_cash_transfer(p_transfer_id uuid)
returns void language sql set search_path='public','private','pg_temp' as $function$
 select private.restore_cancelled_cash_transfer_impl($1); $function$;

revoke all on function private.restore_cancelled_cash_document_impl(uuid) from public,anon;
grant execute on function private.restore_cancelled_cash_document_impl(uuid) to authenticated;
revoke all on function public.restore_cancelled_cash_document(uuid) from public,anon;
grant execute on function public.restore_cancelled_cash_document(uuid) to authenticated;
revoke all on function private.restore_cancelled_sales_invoice_draft_impl(uuid) from public,anon;
grant execute on function private.restore_cancelled_sales_invoice_draft_impl(uuid) to authenticated;
revoke all on function public.restore_cancelled_sales_invoice_draft(uuid) from public,anon;
grant execute on function public.restore_cancelled_sales_invoice_draft(uuid) to authenticated;
revoke all on function private.restore_cancelled_cash_transfer_impl(uuid) from public,anon;
grant execute on function private.restore_cancelled_cash_transfer_impl(uuid) to authenticated;
revoke all on function public.restore_cancelled_cash_transfer(uuid) from public,anon;
grant execute on function public.restore_cancelled_cash_transfer(uuid) to authenticated;

create or replace function private.delete_operation_permanently_impl(p_kind text,p_id uuid)
returns void language plpgsql security definer set search_path='' as $function$
declare
 v_org uuid; v_branch uuid; v_snapshot jsonb; v_journals uuid[]; v_journal uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_kind not in ('sales_invoice','purchase_invoice','cash_document','cash_transfer') then
  raise exception 'Operation type is not supported for permanent deletion' using errcode='22023';
 end if;

 if p_kind in ('sales_invoice','purchase_invoice') then
  select d.organization_id,d.branch_id,to_jsonb(d) into v_org,v_branch,v_snapshot
   from public.documents d where d.id=p_id and d.document_type=p_kind for update;
  if v_org is null then raise exception 'Operation not found' using errcode='P0002'; end if;
  if p_kind='sales_invoice' and not private.has_permission('sales.create',v_branch) then
   raise exception 'You do not have permission to permanently delete this operation' using errcode='42501';
  end if;
  if p_kind='purchase_invoice' and not private.has_permission('purchases.create',v_branch) then
   raise exception 'You do not have permission to permanently delete this operation' using errcode='42501';
  end if;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_org,v_branch,auth.uid(),'operation.permanently_deleted',p_kind,p_id,v_snapshot,jsonb_build_object('deleted',true));

  perform set_config('storage.allow_delete_query','true',true);
  delete from storage.objects o where o.bucket_id='ms-factory-attachments'
   and o.name in (select storage_path from public.document_attachments where entity_id=p_id);
  perform set_config('storage.allow_delete_query','false',true);
  delete from public.document_attachments where entity_id=p_id;

  delete from public.cash_document_allocations where invoice_document_id=p_id;
  delete from public.cash_document_return_allocations
   where sales_return_id in (select id from public.sales_returns where sales_invoice_document_id=p_id)
      or purchase_return_id in (select id from public.purchase_returns where purchase_invoice_document_id=p_id);
  delete from public.sales_invoice_allocations
   where invoice_line_id in (select id from public.document_lines where document_id=p_id);

  delete from public.stock_movements
   where sales_return_id in (select id from public.sales_returns where sales_invoice_document_id=p_id)
      or purchase_return_id in (select id from public.purchase_returns where purchase_invoice_document_id=p_id);
  delete from public.sales_return_lines
   where sales_return_id in (select id from public.sales_returns where sales_invoice_document_id=p_id);
  delete from public.purchase_return_lines
   where purchase_return_id in (select id from public.purchase_returns where purchase_invoice_document_id=p_id);
  delete from public.sales_returns where sales_invoice_document_id=p_id;
  delete from public.purchase_returns where purchase_invoice_document_id=p_id;

  delete from public.stock_movements where source_document_id=p_id;

  with recursive chain(id) as (
   select journal_id from (
    select journal_id from public.sales_invoices where document_id=p_id
    union all
    select journal_id from public.purchase_invoices where document_id=p_id
   ) s where journal_id is not null
   union
   select j.id from public.journals j join chain c on j.reversal_of=c.id
  ) select coalesce(array_agg(distinct id),'{}'::uuid[]) into v_journals from chain;

  update public.sales_invoices set journal_id=null where document_id=p_id and journal_id=any(v_journals);
  update public.purchase_invoices set journal_id=null where document_id=p_id and journal_id=any(v_journals);
  update public.stock_counts set journal_id=null where journal_id=any(v_journals);
  update public.production_cost_entries set journal_id=null where journal_id=any(v_journals);
  update public.production_receipts set journal_id=null where journal_id=any(v_journals);
  update public.production_receipts set scrap_journal_id=null where scrap_journal_id=any(v_journals);
  update public.subcontract_job_costs set journal_id=null where journal_id=any(v_journals);
  update public.subcontract_job_receipts set journal_id=null where journal_id=any(v_journals);
  update public.subcontract_job_receipts set waste_journal_id=null where waste_journal_id=any(v_journals);
  update public.treasury_opening_balances set journal_id=null where journal_id=any(v_journals);
  update public.hr_payroll_disbursements set journal_id=null where journal_id=any(v_journals);

  loop
   delete from public.journals j where j.id=any(v_journals)
    and not exists(select 1 from public.journals r where r.reversal_of=j.id);
   exit when not found;
  end loop;

  delete from public.document_lines where document_id=p_id;
  delete from public.documents where id=p_id;

 elsif p_kind='cash_document' then
  select c.organization_id,c.branch_id,c.journal_id,to_jsonb(c) into v_org,v_branch,v_journal,v_snapshot
   from public.cash_documents c where c.id=p_id for update;
  if v_org is null then raise exception 'Operation not found' using errcode='P0002'; end if;
  if not private.has_permission('treasury.manage',v_branch) then
   raise exception 'You do not have permission to permanently delete this operation' using errcode='42501';
  end if;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_org,v_branch,auth.uid(),'operation.permanently_deleted',p_kind,p_id,v_snapshot,jsonb_build_object('deleted',true));

  perform set_config('storage.allow_delete_query','true',true);
  delete from storage.objects o where o.bucket_id='ms-factory-attachments'
   and o.name in (select storage_path from public.document_attachments where entity_id=p_id);
  perform set_config('storage.allow_delete_query','false',true);
  delete from public.document_attachments where entity_id=p_id;

  delete from public.bank_reconciliation_lines where cash_document_id=p_id;
  delete from public.cash_document_return_allocations where cash_document_id=p_id;
  delete from public.cash_document_allocations where cash_document_id=p_id;

  if v_journal is not null then
   with recursive chain(id) as (
    select v_journal
    union
    select j.id from public.journals j join chain c on j.reversal_of=c.id
   ) select coalesce(array_agg(distinct id),'{}'::uuid[]) into v_journals from chain;
   update public.cash_documents set journal_id=null where id=p_id;
   update public.stock_counts set journal_id=null where journal_id=any(v_journals);
   update public.production_cost_entries set journal_id=null where journal_id=any(v_journals);
   update public.production_receipts set journal_id=null where journal_id=any(v_journals);
   update public.production_receipts set scrap_journal_id=null where scrap_journal_id=any(v_journals);
   update public.subcontract_job_costs set journal_id=null where journal_id=any(v_journals);
   update public.subcontract_job_receipts set journal_id=null where journal_id=any(v_journals);
   update public.subcontract_job_receipts set waste_journal_id=null where waste_journal_id=any(v_journals);
   update public.treasury_opening_balances set journal_id=null where journal_id=any(v_journals);
   update public.hr_payroll_disbursements set journal_id=null where journal_id=any(v_journals);
   loop
    delete from public.journals j where j.id=any(v_journals)
     and not exists(select 1 from public.journals r where r.reversal_of=j.id);
    exit when not found;
   end loop;
  end if;

  delete from public.cash_documents where id=p_id;

 else
  select t.organization_id,t.branch_id,t.journal_id,to_jsonb(t) into v_org,v_branch,v_journal,v_snapshot
   from public.cash_transfers t where t.id=p_id for update;
  if v_org is null then raise exception 'Operation not found' using errcode='P0002'; end if;
  if not private.has_permission('treasury.manage',v_branch) then
   raise exception 'You do not have permission to permanently delete this operation' using errcode='42501';
  end if;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_org,v_branch,auth.uid(),'operation.permanently_deleted',p_kind,p_id,v_snapshot,jsonb_build_object('deleted',true));

  delete from public.bank_reconciliation_lines where cash_transfer_id=p_id;

  if v_journal is not null then
   with recursive chain(id) as (
    select v_journal
    union
    select j.id from public.journals j join chain c on j.reversal_of=c.id
   ) select coalesce(array_agg(distinct id),'{}'::uuid[]) into v_journals from chain;
   update public.cash_transfers set journal_id=null where id=p_id;
   update public.stock_counts set journal_id=null where journal_id=any(v_journals);
   update public.production_cost_entries set journal_id=null where journal_id=any(v_journals);
   update public.production_receipts set journal_id=null where journal_id=any(v_journals);
   update public.production_receipts set scrap_journal_id=null where scrap_journal_id=any(v_journals);
   update public.subcontract_job_costs set journal_id=null where journal_id=any(v_journals);
   update public.subcontract_job_receipts set journal_id=null where journal_id=any(v_journals);
   update public.subcontract_job_receipts set waste_journal_id=null where waste_journal_id=any(v_journals);
   update public.treasury_opening_balances set journal_id=null where journal_id=any(v_journals);
   update public.hr_payroll_disbursements set journal_id=null where journal_id=any(v_journals);
   loop
    delete from public.journals j where j.id=any(v_journals)
     and not exists(select 1 from public.journals r where r.reversal_of=j.id);
    exit when not found;
   end loop;
  end if;

  delete from public.cash_transfers where id=p_id;
 end if;
end;$function$;

create or replace function public.delete_operation_permanently(p_kind text,p_id uuid)
returns void language sql set search_path='public','private','pg_temp' as $function$
 select private.delete_operation_permanently_impl($1,$2); $function$;

revoke all on function private.delete_operation_permanently_impl(text,uuid) from public,anon;
grant execute on function private.delete_operation_permanently_impl(text,uuid) to authenticated;
revoke all on function public.delete_operation_permanently(text,uuid) from public,anon;
grant execute on function public.delete_operation_permanently(text,uuid) to authenticated;
