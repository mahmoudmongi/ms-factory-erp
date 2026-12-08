create or replace function private.update_cash_document_draft_match_multi(
 p_cash_document_id uuid,p_party_id uuid,p_invoice_allocations jsonb,p_account_allocations jsonb
) returns void language plpgsql security definer set search_path=''
as $$
declare
 v_doc public.cash_documents%rowtype;v_party public.parties%rowtype;v_invoice public.documents%rowtype;v_account public.chart_of_accounts%rowtype;
 v_expected_invoice_type text;v_item jsonb;v_invoice_id uuid;v_account_id uuid;v_amount numeric;v_sum numeric:=0;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Voucher not found'; end if;
 if v_doc.status<>'draft' then raise exception 'Only draft vouchers can be matched'; end if;
 if v_doc.document_type not in ('receipt','payment') then raise exception 'Only receipts and payments support this matching workflow'; end if;
 if not private.has_permission('treasury.manage',v_doc.branch_id) then raise exception 'Treasury management permission required'; end if;
 if jsonb_typeof(coalesce(p_invoice_allocations,'[]'::jsonb))<>'array' or jsonb_typeof(coalesce(p_account_allocations,'[]'::jsonb))<>'array' then raise exception 'Matching rows must be arrays'; end if;

 if jsonb_array_length(coalesce(p_account_allocations,'[]'::jsonb))>0 then
  if p_party_id is not null or jsonb_array_length(coalesce(p_invoice_allocations,'[]'::jsonb))>0 then raise exception 'Choose invoice allocations or general ledger allocations, not both'; end if;
  if exists(select 1 from jsonb_array_elements(p_account_allocations) x group by x->>'account_id' having count(*)>1) then raise exception 'The same account cannot be repeated in voucher allocations'; end if;
  for v_item in select value from jsonb_array_elements(p_account_allocations)
  loop
   v_account_id:=nullif(v_item->>'account_id','')::uuid;
   v_amount:=nullif(v_item->>'allocated_amount','')::numeric;
   if v_account_id is null or v_amount is null or v_amount<=0 then raise exception 'Choose an account and enter a positive allocation amount'; end if;
   select * into v_account from public.chart_of_accounts where id=v_account_id and organization_id=v_doc.organization_id and is_active and allow_posting and account_code not in ('1100','1110','1200','2100');
   if not found then raise exception 'Select an active posting account other than cash, bank, receivables or payables'; end if;
   v_sum:=v_sum+v_amount;
  end loop;
  if round(v_sum,2)<>round(v_doc.amount,2) then raise exception 'General ledger allocations must equal voucher amount'; end if;
  update public.cash_documents set party_id=null where id=v_doc.id;
  delete from public.cash_document_allocations where cash_document_id=v_doc.id;
  delete from public.cash_document_account_allocations where cash_document_id=v_doc.id;
  for v_item in select value from jsonb_array_elements(p_account_allocations)
  loop
   insert into public.cash_document_account_allocations(cash_document_id,account_id,allocated_amount,memo)
   values(v_doc.id,(v_item->>'account_id')::uuid,(v_item->>'allocated_amount')::numeric,nullif(btrim(v_item->>'memo'),''));
  end loop;
  perform private.validate_cash_document_allocations_with_gl_impl(v_doc.id);
 else
  if p_party_id is null then raise exception 'Select a party or use general ledger accounts'; end if;
  if jsonb_array_length(coalesce(p_invoice_allocations,'[]'::jsonb))=0 then raise exception 'Add at least one invoice allocation'; end if;
  select * into v_party from public.parties where id=p_party_id and organization_id=v_doc.organization_id and is_active
   and case when v_doc.document_type='receipt' then party_kind in ('customer','both') else party_kind in ('supplier','both','subcontractor') end;
  if not found then raise exception 'Selected party does not match the voucher type'; end if;
  v_expected_invoice_type:=case when v_doc.document_type='receipt' then 'sales_invoice' else 'purchase_invoice' end;
  if exists(select 1 from jsonb_array_elements(p_invoice_allocations) x group by x->>'invoice_document_id' having count(*)>1) then raise exception 'The same invoice cannot be repeated in voucher allocations'; end if;
  for v_item in select value from jsonb_array_elements(p_invoice_allocations)
  loop
   v_invoice_id:=nullif(v_item->>'invoice_document_id','')::uuid;
   v_amount:=nullif(v_item->>'allocated_amount','')::numeric;
   if v_invoice_id is null or v_amount is null or v_amount<=0 then raise exception 'Choose an invoice and enter a positive allocation amount'; end if;
   select * into v_invoice from public.documents d where d.id=v_invoice_id and d.organization_id=v_doc.organization_id and d.branch_id=v_doc.branch_id and d.party_id=p_party_id and d.document_type=v_expected_invoice_type and d.status='posted' and d.currency_code=v_doc.currency_code for update;
   if not found then raise exception 'Each invoice must be posted and belong to the selected party and currency'; end if;
   if abs(v_invoice.exchange_rate-v_doc.exchange_rate)>0.000001 then raise exception 'Invoice and voucher exchange rates differ'; end if;
   if v_expected_invoice_type='sales_invoice' and not exists(select 1 from public.sales_invoices si where si.document_id=v_invoice.id and si.journal_id is not null) then raise exception 'Sales invoice has no posted accounting journal'; end if;
   if v_expected_invoice_type='purchase_invoice' and not exists(select 1 from public.purchase_invoices pi where pi.document_id=v_invoice.id and pi.journal_id is not null) then raise exception 'Purchase invoice has no posted accounting journal'; end if;
   v_sum:=v_sum+v_amount;
  end loop;
  if round(v_sum,2)<>round(v_doc.amount,2) then raise exception 'Invoice allocations must equal voucher amount'; end if;
  update public.cash_documents set party_id=p_party_id where id=v_doc.id;
  delete from public.cash_document_account_allocations where cash_document_id=v_doc.id;
  delete from public.cash_document_allocations where cash_document_id=v_doc.id;
  for v_item in select value from jsonb_array_elements(p_invoice_allocations)
  loop
   insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
   values(v_doc.id,(v_item->>'invoice_document_id')::uuid,(v_item->>'allocated_amount')::numeric);
  end loop;
  perform private.validate_cash_document_allocations_impl(v_doc.id);
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.matched','cash_documents',v_doc.id,
  jsonb_build_object('party_id',p_party_id,'invoice_allocations',coalesce(p_invoice_allocations,'[]'::jsonb),'account_allocations',coalesce(p_account_allocations,'[]'::jsonb)));
end; $$;
revoke all on function private.update_cash_document_draft_match_multi(uuid,uuid,jsonb,jsonb) from public;
grant execute on function private.update_cash_document_draft_match_multi(uuid,uuid,jsonb,jsonb) to authenticated;

create or replace function public.update_cash_document_draft_match_multi(
 p_cash_document_id uuid,p_party_id uuid,p_invoice_allocations jsonb,p_account_allocations jsonb
) returns void language sql security invoker set search_path=''
as $$ select private.update_cash_document_draft_match_multi($1,$2,$3,$4); $$;
revoke all on function public.update_cash_document_draft_match_multi(uuid,uuid,jsonb,jsonb) from public,anon;
grant execute on function public.update_cash_document_draft_match_multi(uuid,uuid,jsonb,jsonb) to authenticated;