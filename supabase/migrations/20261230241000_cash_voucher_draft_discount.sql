-- A settlement discount can be entered on the voucher itself. It is stored on
-- the draft/approved voucher and applied after posting: invoice vouchers post
-- 4910/4110, while a cost-order voucher already capitalizes the net cash paid,
-- so its discount only explains the difference and must not reduce cost twice.
create or replace function private.set_cash_document_discount_impl(
  p_cash_document_id uuid,
  p_discount_amount numeric
) returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_doc public.cash_documents%rowtype;
  v_order public.production_orders%rowtype;
  v_job public.subcontract_jobs%rowtype;
  v_amount numeric := round(coalesce(p_discount_amount, 0), 2);
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_doc from public.cash_documents where id = p_cash_document_id for update;
  if not found then raise exception 'Cash voucher not found' using errcode = 'P0002'; end if;
  if not private.has_permission('treasury.manage', v_doc.branch_id) then
    raise exception 'Treasury management permission required' using errcode = '42501';
  end if;
  if v_doc.status not in ('draft', 'approved') then
    raise exception 'Only a draft or approved voucher can change its discount' using errcode = '22023';
  end if;
  if v_doc.document_type not in ('receipt', 'payment') then
    raise exception 'Settlement discounts apply to receipts and payments only' using errcode = '22023';
  end if;
  if v_amount < 0 then raise exception 'Discount cannot be negative' using errcode = '22023'; end if;
  if v_amount > 0 and v_doc.party_id is null then
    raise exception 'A settlement discount requires a party' using errcode = '22023';
  end if;
  if v_doc.production_order_id is not null then
    select * into v_order from public.production_orders where id = v_doc.production_order_id;
    if not found then raise exception 'Production order not found' using errcode = 'P0002'; end if;
    if v_amount > v_doc.amount + 0.005 then
      raise exception 'Cost-order discount cannot exceed the paid amount' using errcode = '23514';
    end if;
  elsif v_doc.subcontract_job_id is not null then
    select * into v_job from public.subcontract_jobs where id = v_doc.subcontract_job_id;
    if not found then raise exception 'Subcontract job not found' using errcode = 'P0002'; end if;
    if v_amount > v_doc.amount + 0.005 then
      raise exception 'Cost-order discount cannot exceed the paid amount' using errcode = '23514';
    end if;
  end if;

  update public.cash_documents set discount_amount = v_amount where id = v_doc.id;
  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_doc.organization_id, v_doc.branch_id, auth.uid(), 'treasury.voucher.discount_changed',
    'cash_documents', v_doc.id,
    jsonb_build_object('discount_amount', v_doc.discount_amount),
    jsonb_build_object('discount_amount', v_amount));
end;
$function$;

create or replace function public.set_cash_document_discount(p_cash_document_id uuid, p_discount_amount numeric)
returns void language sql security invoker set search_path = ''
as $function$ select private.set_cash_document_discount_impl($1, $2); $function$;

revoke all on function private.set_cash_document_discount_impl(uuid, numeric) from public, anon;
grant execute on function private.set_cash_document_discount_impl(uuid, numeric) to authenticated;
revoke all on function public.set_cash_document_discount(uuid, numeric) from public, anon;
grant execute on function public.set_cash_document_discount(uuid, numeric) to authenticated;
