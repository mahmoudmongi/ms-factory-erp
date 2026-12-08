create or replace function private.update_cash_document_draft_match(
  p_cash_document_id uuid,
  p_party_id uuid,
  p_invoice_document_id uuid,
  p_allocated_amount numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.cash_documents%rowtype;
  v_party public.parties%rowtype;
  v_invoice public.documents%rowtype;
  v_expected_invoice_type text;
  v_invoice_total numeric;
  v_reserved numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
  if not found then raise exception 'Voucher not found'; end if;
  if v_doc.status<>'draft' then raise exception 'Only draft vouchers can be matched'; end if;
  if not private.has_permission('treasury.manage',v_doc.branch_id) then raise exception 'Treasury management permission required'; end if;

  if p_party_id is null then
    raise exception 'Select the customer or supplier before matching the voucher';
  end if;
  select * into v_party from public.parties
  where id=p_party_id and organization_id=v_doc.organization_id and is_active
    and case when v_doc.document_type in ('receipt','customer_refund')
      then party_kind in ('customer','both')
      else party_kind in ('supplier','both','subcontractor') end;
  if not found then raise exception 'Selected party does not match the voucher type'; end if;

  v_expected_invoice_type:=case when v_doc.document_type in ('receipt','customer_refund') then 'sales_invoice' else 'purchase_invoice' end;
  if p_invoice_document_id is null then
    if coalesce(p_allocated_amount,0)<>0 then raise exception 'Choose an invoice before entering an allocation amount'; end if;
  else
    if p_allocated_amount is null or p_allocated_amount<=0 or p_allocated_amount>v_doc.amount then
      raise exception 'Invoice allocation must be positive and cannot exceed voucher amount';
    end if;
    select * into v_invoice from public.documents d
    where d.id=p_invoice_document_id and d.organization_id=v_doc.organization_id
      and d.branch_id=v_doc.branch_id and d.party_id=p_party_id
      and d.document_type=v_expected_invoice_type and d.status='posted'
      and d.currency_code=v_doc.currency_code
    for update;
    if not found then raise exception 'Invoice must be posted and belong to the selected party and currency'; end if;
    select coalesce(sum(dl.line_total),0) into v_invoice_total
    from public.document_lines dl where dl.document_id=v_invoice.id;
    select coalesce(sum(a.allocated_amount),0) into v_reserved
    from public.cash_document_allocations a
    join public.cash_documents cd on cd.id=a.cash_document_id
    where a.invoice_document_id=v_invoice.id and cd.status<>'cancelled'
      and a.cash_document_id<>v_doc.id;
    if p_allocated_amount>v_invoice_total-v_reserved+0.005 then
      raise exception 'Allocation exceeds the remaining invoice balance';
    end if;
  end if;

  update public.cash_documents set party_id=p_party_id where id=v_doc.id;
  delete from public.cash_document_allocations where cash_document_id=v_doc.id;
  if p_invoice_document_id is not null then
    insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
    values(v_doc.id,p_invoice_document_id,p_allocated_amount);
  end if;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.matched','cash_documents',v_doc.id,
    jsonb_build_object('party_id',p_party_id,'invoice_document_id',p_invoice_document_id,'allocated_amount',coalesce(p_allocated_amount,0)));
end;
$$;

revoke all on function private.update_cash_document_draft_match(uuid,uuid,uuid,numeric) from public;
grant execute on function private.update_cash_document_draft_match(uuid,uuid,uuid,numeric) to authenticated;

create or replace function public.update_cash_document_draft_match(
  p_cash_document_id uuid,p_party_id uuid,p_invoice_document_id uuid,p_allocated_amount numeric
)
returns void
language sql
security invoker
set search_path = ''
as $$
  select private.update_cash_document_draft_match($1,$2,$3,$4);
$$;

revoke all on function public.update_cash_document_draft_match(uuid,uuid,uuid,numeric) from public,anon;
grant execute on function public.update_cash_document_draft_match(uuid,uuid,uuid,numeric) to authenticated;
