-- A draft voucher may be saved before it is matched: creating a draft never
-- required its sources/allocations to add up to the amount, but every header
-- save re-validated that sum, so editing the notes on an unmatched draft failed
-- with "Voucher amount must equal total allocations; re-match the voucher first"
-- (production drafts CR-0001/CR-0004/CR-0005). The sums are now reconciled only
-- when the amount itself changes, which is the case the rule was written for.
-- their sources. Posting, approval and cancellation keep their own RPCs.
create or replace function private.update_cash_document_draft_header_impl(
  p_cash_document_id uuid,
  p_document_date date,
  p_amount numeric,
  p_reference_number text,
  p_notes text
) returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.cash_documents%rowtype;
  v_tender_count integer;
  v_tender_sum numeric := 0;
  v_alloc public.cash_document_allocations%rowtype;
  v_alloc_total numeric := 0;
  v_alloc_count integer := 0;
  v_account_alloc_total numeric := 0;
  v_account_alloc_count integer := 0;
  v_invoice public.documents%rowtype;
  v_invoice_total numeric;
  v_paid numeric;
  v_expected_type text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_doc from public.cash_documents where id = p_cash_document_id for update;
  if not found then raise exception 'Voucher not found' using errcode='P0002'; end if;
  if v_doc.status <> 'draft' then raise exception 'Only draft vouchers can be edited' using errcode='22023'; end if;
  if not private.has_permission('treasury.manage', v_doc.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
  if p_document_date is null or p_amount is null or p_amount <= 0
    or length(trim(coalesce(v_doc.currency_code, ''))) <> 3 then
    raise exception 'Voucher header is invalid' using errcode='22023';
  end if;

  select count(*), coalesce(sum(amount), 0) into v_tender_count, v_tender_sum
  from public.cash_document_tenders where cash_document_id = v_doc.id;
  if v_tender_count = 0 then
    v_tender_count := 1;
    v_tender_sum := v_doc.amount;
  end if;
  if round(p_amount, 2) <> round(v_doc.amount, 2)
     and round(v_tender_sum, 2) <> round(p_amount, 2) then
    if v_tender_count <> 1 then
      raise exception 'Mixed-source voucher total cannot change; edit its payment sources first' using errcode='23514';
    end if;
    update public.cash_document_tenders set amount = p_amount where cash_document_id = v_doc.id;
    v_tender_sum := p_amount;
  end if;

  select coalesce(sum(allocated_amount), 0), count(*) into v_alloc_total, v_alloc_count
  from public.cash_document_allocations where cash_document_id = v_doc.id;
  select coalesce(sum(allocated_amount), 0), count(*) into v_account_alloc_total, v_account_alloc_count
  from public.cash_document_account_allocations where cash_document_id = v_doc.id;
  if round(p_amount, 2) <> round(v_doc.amount, 2)
     and round(v_alloc_total + v_account_alloc_total, 2) <> round(p_amount, 2) then
    if v_alloc_count = 1 and v_account_alloc_count = 0 then
      update public.cash_document_allocations set allocated_amount = p_amount where cash_document_id = v_doc.id;
      v_alloc_total := p_amount;
    elsif v_alloc_count = 0 and v_account_alloc_count = 1 then
      update public.cash_document_account_allocations set allocated_amount = p_amount where cash_document_id = v_doc.id;
      v_account_alloc_total := p_amount;
    elsif v_alloc_count > 0 or v_account_alloc_count > 0 then
      raise exception 'Voucher amount must equal total allocations; re-match the voucher first' using errcode='23514';
    end if;
  end if;

  if v_alloc_count > 0 then
    v_expected_type := case when v_doc.document_type = 'receipt' then 'sales_invoice' else 'purchase_invoice' end;
    for v_alloc in select * from public.cash_document_allocations where cash_document_id = v_doc.id loop
      select * into v_invoice from public.documents d
      where d.id = v_alloc.invoice_document_id and d.organization_id = v_doc.organization_id
        and d.branch_id = v_doc.branch_id and d.party_id = v_doc.party_id
        and d.document_type = v_expected_type and d.status = 'posted'
        and d.currency_code = v_doc.currency_code
      for update;
      if not found then
        raise exception 'Invoice is not posted, does not belong to this party, or uses another currency' using errcode='22023';
      end if;
      select coalesce(sum(dl.line_total), 0) into v_invoice_total
      from public.document_lines dl where dl.document_id = v_invoice.id;
      select coalesce(sum(a.allocated_amount), 0) into v_paid
      from public.cash_document_allocations a
      join public.cash_documents cd on cd.id = a.cash_document_id
      where a.invoice_document_id = v_invoice.id and cd.status <> 'cancelled' and cd.id <> v_doc.id;
      if v_alloc.allocated_amount > v_invoice_total - v_paid + 0.005 then
        raise exception 'Allocation exceeds the outstanding invoice balance' using errcode='23514';
      end if;
    end loop;
  end if;

  update public.cash_documents
  set document_date = p_document_date,
      amount = p_amount,
      reference_number = nullif(trim(p_reference_number), ''),
      notes = nullif(trim(p_notes), '')
  where id = v_doc.id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data)
  values (v_doc.organization_id, v_doc.branch_id, auth.uid(), 'treasury.voucher.header.updated', 'cash_documents', v_doc.id,
    jsonb_build_object('document_date', p_document_date, 'amount', p_amount,
      'reference_number', nullif(trim(p_reference_number), ''), 'notes', nullif(trim(p_notes), '')));
end;
$$;

create or replace function public.update_cash_document_draft_header(
  p_cash_document_id uuid,
  p_document_date date,
  p_amount numeric,
  p_reference_number text,
  p_notes text
) returns void language sql set search_path = ''
as $$ select private.update_cash_document_draft_header_impl($1, $2, $3, $4, $5); $$;

revoke all on function public.update_cash_document_draft_header(uuid,date,numeric,text,text) from public, anon;
grant execute on function public.update_cash_document_draft_header(uuid,date,numeric,text,text) to authenticated;
