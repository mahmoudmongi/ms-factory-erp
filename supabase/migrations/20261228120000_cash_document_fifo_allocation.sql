-- Owner requirement (2026-12-28): a voucher settles the party's oldest open
-- invoice first. The matching screen was manual only, so vouchers created
-- without picking an invoice (production drafts CR-0001/CR-0004/CR-0005) could
-- never be matched without hand-filling every line. This RPC fills the
-- voucher's invoice allocations FIFO — oldest document date first, then
-- document number — and reports how much stayed unallocated as an advance.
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
    select d.id,
           coalesce((select sum(dl.line_total) from public.document_lines dl where dl.document_id = d.id), 0)
             - coalesce(d.header_discount_amount, 0)
             - coalesce((select sum(a.allocated_amount)
                         from public.cash_document_allocations a
                         join public.cash_documents cd on cd.id = a.cash_document_id
                         where a.invoice_document_id = d.id
                           and cd.status <> 'cancelled'
                           and cd.id <> v_doc.id), 0) as open_amount
    from public.documents d
    where d.organization_id = v_doc.organization_id
      and d.branch_id = v_doc.branch_id
      and d.party_id = v_doc.party_id
      and d.document_type = v_type
      and d.status = 'posted'
      and d.currency_code = v_doc.currency_code
    order by d.document_date, d.document_number, d.id
  loop
    exit when v_remaining <= 0.005;
    v_open := round(v_invoice.open_amount, 2);
    continue when v_open <= 0.005;
    v_take := least(v_remaining, v_open);
    insert into public.cash_document_allocations(cash_document_id, invoice_document_id, allocated_amount)
    values (v_doc.id, v_invoice.id, v_take);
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

create or replace function public.allocate_cash_document_fifo(p_cash_document_id uuid)
returns jsonb language sql set search_path = ''
as $$ select private.allocate_cash_document_fifo_impl($1); $$;

revoke all on function private.allocate_cash_document_fifo_impl(uuid) from public, anon;
revoke all on function public.allocate_cash_document_fifo(uuid) from public, anon;
grant execute on function public.allocate_cash_document_fifo(uuid) to authenticated;

comment on function public.allocate_cash_document_fifo(uuid) is
  'Settles the voucher against the party''s open invoices oldest-first (FIFO) and returns allocated/invoices/leftover.';
