CREATE OR REPLACE FUNCTION private.update_cash_document_draft_match(p_cash_document_id uuid, p_party_id uuid, p_invoice_document_id uuid, p_allocated_amount numeric, p_account_id uuid, p_account_allocated_amount numeric, p_memo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_doc public.cash_documents%rowtype;v_party public.parties%rowtype;v_invoice public.documents%rowtype;v_expected_invoice_type text;v_invoice_total numeric;v_reserved numeric;v_account public.chart_of_accounts%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Voucher not found'; end if;
 if v_doc.status<>'draft' then raise exception 'Only draft vouchers can be matched'; end if;
 if not private.has_permission('treasury.manage',v_doc.branch_id) then raise exception 'Treasury management permission required'; end if;
 if p_account_id is not null then
  if v_doc.document_type not in ('receipt','payment') then raise exception 'General ledger matching is supported for receipts and payments only'; end if;
  if p_party_id is not null or p_invoice_document_id is not null or coalesce(p_allocated_amount,0)<>0 then raise exception 'Choose either a party/invoice or a general ledger account'; end if;
  if p_account_allocated_amount is null or round(p_account_allocated_amount,2)<>round(v_doc.amount,2) then raise exception 'General ledger allocation must equal voucher amount'; end if;
  select * into v_account from public.chart_of_accounts where id=p_account_id and organization_id=v_doc.organization_id and is_active and allow_posting and account_code not in ('1100','1110','1200','2100');
  if not found then raise exception 'Select an active posting account other than cash, bank, receivables or payables'; end if;
  update public.cash_documents set party_id=null where id=v_doc.id;
  delete from public.cash_document_allocations where cash_document_id=v_doc.id;
  delete from public.cash_document_account_allocations where cash_document_id=v_doc.id;
  insert into public.cash_document_account_allocations(cash_document_id,account_id,allocated_amount,memo) values(v_doc.id,p_account_id,p_account_allocated_amount,nullif(btrim(p_memo),''));
 else
  if p_party_id is null then raise exception 'Select a party or a general ledger account'; end if;
  if coalesce(p_account_allocated_amount,0)<>0 then raise exception 'General ledger allocation amount must be zero when matching a party'; end if;
  select * into v_party from public.parties where id=p_party_id and organization_id=v_doc.organization_id and is_active and case when v_doc.document_type in ('receipt','customer_refund') then party_kind in ('customer','both') else party_kind in ('supplier','both','subcontractor') end;
  if not found then raise exception 'Selected party does not match the voucher type'; end if;
  v_expected_invoice_type:=case when v_doc.document_type in ('receipt','customer_refund') then 'sales_invoice' else 'purchase_invoice' end;
  if p_invoice_document_id is null then if coalesce(p_allocated_amount,0)<>0 then raise exception 'Choose an invoice before entering an allocation amount'; end if;
  else
   if p_allocated_amount is null or round(p_allocated_amount,2)<>round(v_doc.amount,2) then raise exception 'Single invoice allocation must equal voucher amount; split the voucher before matching multiple invoices'; end if;
   select * into v_invoice from public.documents d where d.id=p_invoice_document_id and d.organization_id=v_doc.organization_id and d.branch_id=v_doc.branch_id and d.party_id=p_party_id and d.document_type=v_expected_invoice_type and d.status='posted' and d.currency_code=v_doc.currency_code for update;
   if not found then raise exception 'Invoice must be posted and belong to the selected party and currency'; end if;
   if v_expected_invoice_type='sales_invoice' and not exists(select 1 from public.sales_invoices si where si.document_id=v_invoice.id and si.journal_id is not null) then raise exception 'Sales invoice has no posted accounting journal'; end if;
   if v_expected_invoice_type='purchase_invoice' and not exists(select 1 from public.purchase_invoices pi where pi.document_id=v_invoice.id and pi.journal_id is not null) then raise exception 'Purchase invoice has no posted accounting journal'; end if;
   select coalesce(sum(dl.line_total),0) into v_invoice_total from public.document_lines dl where dl.document_id=v_invoice.id;
   select coalesce(sum(a.allocated_amount),0) into v_reserved from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id where a.invoice_document_id=v_invoice.id and cd.status<>'cancelled' and a.cash_document_id<>v_doc.id;
   if p_allocated_amount>v_invoice_total-v_reserved+0.005 then raise exception 'Allocation exceeds the remaining invoice balance'; end if;
  end if;
  update public.cash_documents set party_id=p_party_id where id=v_doc.id;
  delete from public.cash_document_account_allocations where cash_document_id=v_doc.id;
  delete from public.cash_document_allocations where cash_document_id=v_doc.id;
  if p_invoice_document_id is not null then insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount) values(v_doc.id,p_invoice_document_id,p_allocated_amount); end if;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data) values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.matched','cash_documents',v_doc.id,jsonb_build_object('party_id',p_party_id,'invoice_document_id',p_invoice_document_id,'allocated_amount',coalesce(p_allocated_amount,0),'account_id',p_account_id,'account_allocated_amount',coalesce(p_account_allocated_amount,0),'memo',p_memo));
end; $function$
;