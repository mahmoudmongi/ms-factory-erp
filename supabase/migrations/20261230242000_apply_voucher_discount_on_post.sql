-- Apply a voucher-form settlement discount as part of posting, so every caller
-- (UI or API) gets the same journal. Cost-order vouchers are skipped: their
-- cost entry is already the net cash paid, and reducing it again would double-count.
create or replace function private.clear_cash_document_discount_impl(p_cash_document_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_doc public.cash_documents%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_doc from public.cash_documents where id = p_cash_document_id for update;
  if not found then raise exception 'Cash voucher not found' using errcode = 'P0002'; end if;
  if not private.has_permission('treasury.manage', v_doc.branch_id) then
    raise exception 'Treasury management permission required' using errcode = '42501';
  end if;
  if v_doc.status <> 'posted' then
    raise exception 'Only a posted voucher can apply its discount' using errcode = '22023';
  end if;
  update public.cash_documents set discount_amount = 0 where id = v_doc.id;
end;
$function$;

create or replace function public.post_cash_document(p_cash_document_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = 'public', 'private', 'pg_temp'
as $function$
declare
  v_journal uuid;
  v_doc public.cash_documents%rowtype;
  v_invoice_id uuid;
begin
  v_journal := private.post_cash_document_impl(p_cash_document_id);
  select * into v_doc from public.cash_documents where id = p_cash_document_id;
  if v_doc.discount_amount > 0
     and v_doc.production_order_id is null
     and v_doc.subcontract_job_id is null then
    select a.invoice_document_id into v_invoice_id
    from public.cash_document_allocations a
    where a.cash_document_id = p_cash_document_id
    order by a.id
    limit 1;
    -- record_cash_document_discount_impl adds to the stored amount; clear it
    -- first so the voucher keeps the amount the user entered.
    perform private.clear_cash_document_discount_impl(p_cash_document_id);
    perform private.record_cash_document_discount_impl(
      p_cash_document_id, v_doc.discount_amount, v_invoice_id, 'Settlement discount');
  end if;
  return v_journal;
end;
$function$;

revoke all on function private.clear_cash_document_discount_impl(uuid) from public, anon;
grant execute on function private.clear_cash_document_discount_impl(uuid) to authenticated;
revoke all on function public.post_cash_document(uuid) from public, anon;
grant execute on function public.post_cash_document(uuid) to authenticated;
