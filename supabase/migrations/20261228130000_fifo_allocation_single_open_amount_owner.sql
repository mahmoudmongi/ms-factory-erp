-- The first FIFO body (20261228120000) recomputed an invoice's open amount
-- from lines minus discount minus posted allocations. Approval rejected the
-- result on Test: private.validate_cash_document_allocations_impl also nets
-- posted returns, refunds and manual-journal FIFO settlements, so an invoice
-- it considers fully settled still looked open to the allocator
-- ("Invoice outstanding balance changed after returns or settlements").
-- v2 asks the single owner — public.dashboard_invoice_outstanding, the same
-- source the dashboard, invoice register and settle flow read — instead of
-- duplicating its arithmetic.
create or replace function private.allocate_cash_document_fifo_impl(p_cash_document_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_doc public.cash_documents%rowtype;
  v_invoice record;
  v_type text;
  v_remaining numeric;
  v_open numeric;
  v_take numeric;
  v_allocated numeric := 0;
  v_count integer := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_doc from public.cash_documents where id = p_cash_document_id for update;
  if not found then raise exception 'Cash voucher not found' using errcode = 'P0002'; end if;
  if not private.has_permission('treasury.manage', v_doc.branch_id) then
    raise exception 'Treasury management permission required' using errcode = '42501';
  end if;
  if v_doc.status not in ('draft', 'approved') then
    raise exception 'Automatic allocation applies to draft or approved vouchers only' using errcode = '22023';
  end if;
  if v_doc.party_id is null then
    raise exception 'Select the party before allocating invoices' using errcode = '22023';
  end if;
  if exists (select 1 from public.cash_document_account_allocations a where a.cash_document_id = v_doc.id) then
    raise exception 'This voucher is matched to ledger accounts; automatic allocation covers invoices only' using errcode = '22023';
  end if;

  v_type := case when v_doc.document_type = 'receipt' then 'sales_invoice' else 'purchase_invoice' end;
  delete from public.cash_document_allocations where cash_document_id = v_doc.id;
  v_remaining := round(v_doc.amount, 2);

  for v_invoice in
    select o.invoice_id, o.remaining
    from public.dashboard_invoice_outstanding(v_doc.branch_id, v_doc.document_date) o
    where o.party_id = v_doc.party_id
      and o.document_type = v_type
      and o.currency_code = v_doc.currency_code
    order by o.document_date, o.document_number, o.invoice_id
  loop
    exit when v_remaining <= 0.005;
    v_open := round(v_invoice.remaining, 2);
    continue when v_open <= 0.005;
    v_take := least(v_remaining, v_open);
    insert into public.cash_document_allocations(cash_document_id, invoice_document_id, allocated_amount)
    values (v_doc.id, v_invoice.invoice_id, v_take);
    v_remaining := round(v_remaining - v_take, 2);
    v_allocated := round(v_allocated + v_take, 2);
    v_count := v_count + 1;
  end loop;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_doc.organization_id, v_doc.branch_id, auth.uid(), 'treasury.voucher.fifo_allocated',
          'cash_documents', v_doc.id, null,
          jsonb_build_object('allocated', v_allocated, 'invoices', v_count, 'leftover', v_remaining));
  return jsonb_build_object('allocated', v_allocated, 'invoices', v_count, 'leftover', v_remaining);
end;
$function$;

revoke all on function private.allocate_cash_document_fifo_impl(uuid) from public, anon;
grant execute on function private.allocate_cash_document_fifo_impl(uuid) to authenticated;
