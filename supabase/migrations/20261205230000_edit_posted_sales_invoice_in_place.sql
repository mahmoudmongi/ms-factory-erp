-- Edit posted sales invoice values in-place while preserving the original posted journal.
-- This deliberately does not create a reversal journal. Quantity/product/variant and source
-- delivery allocations remain immutable; only unit price and discount can be amended.
create or replace function private.edit_posted_sales_invoice_impl(
  p_invoice_id uuid,
  p_lines jsonb,
  p_reason text
) returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.sales_invoices%rowtype;
  v_journal public.journals%rowtype;
  v_old_lines jsonb;
  v_new_lines jsonb;
  v_old_total numeric;
  v_new_total numeric;
  v_base_total numeric;
  v_allocated numeric;
  v_line jsonb;
  v_line_id uuid;
  v_price numeric;
  v_discount numeric;
  v_qty numeric;
  v_line_count integer;
  v_period_count integer;
  v_actor uuid := auth.uid();
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the posted invoice is required' using errcode = '22023';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'Invoice lines must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lines) = 0 then
    raise exception 'Invoice lines are required' using errcode = '22023';
  end if;

  select * into v_invoice
  from public.documents
  where id = p_invoice_id and document_type = 'sales_invoice'
  for update;
  if not found then
    raise exception 'Sales invoice not found' using errcode = 'P0002';
  end if;
  if v_invoice.status <> 'posted' then
    raise exception 'Only posted sales invoices can use this edit operation' using errcode = '22023';
  end if;
  if not private.has_permission('sales.post', v_invoice.branch_id)
     or not private.has_permission('accounting.journal.post', v_invoice.branch_id) then
    raise exception 'Sales posting and journal posting permissions are required' using errcode = '42501';
  end if;

  select * into v_meta
  from public.sales_invoices
  where document_id = p_invoice_id
  for update;
  if not found or v_meta.journal_id is null then
    raise exception 'Posted invoice journal link is missing' using errcode = '23514';
  end if;

  select * into v_journal
  from public.journals
  where id = v_meta.journal_id
  for update;
  if not found or v_journal.status <> 'posted' or v_journal.reversal_of is not null then
    raise exception 'The original posted journal is missing or is not editable' using errcode = '23514';
  end if;
  if exists (select 1 from public.journals where reversal_of = v_journal.id) then
    raise exception 'A reversed journal cannot be edited' using errcode = '23514';
  end if;

  perform fp.id
  from public.financial_periods fp
  where fp.organization_id = v_invoice.organization_id
    and v_invoice.document_date between fp.start_date and fp.end_date
  for share;
  select count(*) into v_period_count
  from public.financial_periods fp
  where fp.organization_id = v_invoice.organization_id
    and v_invoice.document_date between fp.start_date and fp.end_date
    and fp.status = 'open';
  if v_period_count <> 1 then
    raise exception 'The invoice financial period must be open to edit a posted invoice' using errcode = '23514';
  end if;

  if exists (
    select 1 from public.sales_returns r
    where r.sales_invoice_document_id = p_invoice_id
      and r.status <> 'cancelled'
  ) then
    raise exception 'This invoice has a return; edit is blocked to preserve return valuation and settlement history' using errcode = '23514';
  end if;

  select coalesce(sum(a.allocated_amount), 0) into v_allocated
  from public.cash_document_allocations a
  join public.cash_documents c on c.id = a.cash_document_id
  where a.invoice_document_id = p_invoice_id
    and c.status <> 'cancelled';
  
  select coalesce(sum(line_total), 0), count(*),
         coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'product_id', product_id, 'variant_id', variant_id,
           'quantity', quantity, 'unit_price', unit_price,
           'discount_amount', discount_amount, 'line_total', line_total
         ) order by id), '[]'::jsonb)
    into v_old_total, v_line_count, v_old_lines
  from public.document_lines
  where document_id = p_invoice_id;

  if jsonb_array_length(p_lines) <> v_line_count then
    raise exception 'Product lines cannot be added or removed from a posted invoice' using errcode = '23514';
  end if;

  if (select count(distinct x->>'id') from jsonb_array_elements(p_lines) x) <> v_line_count then
    raise exception 'Duplicate invoice line identifiers are not allowed' using errcode = '22023';
  end if;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    begin
      v_line_id := (v_line->>'id')::uuid;
      v_price := (v_line->>'unit_price')::numeric;
      v_discount := (v_line->>'discount_amount')::numeric;
    exception when others then
      raise exception 'Each line requires a valid id, unit price and discount' using errcode = '22023';
    end;

    select quantity into v_qty
    from public.document_lines
    where id = v_line_id and document_id = p_invoice_id
    for update;
    if not found then
      raise exception 'An invoice line does not belong to this invoice' using errcode = '23514';
    end if;
    if v_price is null or v_discount is null or v_price < 0 or v_discount < 0 or v_discount > v_qty * v_price then
      raise exception 'Unit price or discount is invalid for invoice line %', v_line_id using errcode = '22023';
    end if;
    update public.document_lines
      set unit_price = v_price,
          discount_amount = v_discount,
          line_total = round(v_qty * v_price - v_discount, 2)
    where id = v_line_id;
  end loop;

  select coalesce(sum(line_total), 0),
         coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'product_id', product_id, 'variant_id', variant_id,
           'quantity', quantity, 'unit_price', unit_price,
           'discount_amount', discount_amount, 'line_total', line_total
         ) order by id), '[]'::jsonb)
    into v_new_total, v_new_lines
  from public.document_lines
  where document_id = p_invoice_id;

  if v_new_total <= 0 then
    raise exception 'Invoice total must remain positive' using errcode = '23514';
  end if;
  if v_allocated > v_new_total + 0.005 then
    raise exception 'Posted or reserved customer receipts exceed the revised invoice total' using errcode = '23514';
  end if;

  if (select count(*) from public.journal_lines
      where journal_id = v_journal.id and account_code = '1200') <> 1
     or (select count(*) from public.journal_lines
      where journal_id = v_journal.id and account_code = '4100') <> 1 then
    raise exception 'Original journal structure is not supported by the in-place editor' using errcode = '23514';
  end if;

  v_base_total := round(v_new_total * v_invoice.exchange_rate, 2);
  update public.journal_lines
    set debit = v_base_total, credit = 0
  where journal_id = v_journal.id and account_code = '1200';
  update public.journal_lines
    set debit = 0, credit = v_base_total
  where journal_id = v_journal.id and account_code = '4100';

  if (select round(sum(debit), 2) from public.journal_lines where journal_id = v_journal.id)
     <> (select round(sum(credit), 2) from public.journal_lines where journal_id = v_journal.id) then
    raise exception 'The revised original journal is not balanced' using errcode = '23514';
  end if;

  insert into public.audit_log(
    organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    v_invoice.organization_id, v_invoice.branch_id, v_actor,
    'sales_invoice.edited_in_place', 'documents', p_invoice_id,
    jsonb_build_object(
      'reason', trim(p_reason), 'total', v_old_total,
      'lines', v_old_lines, 'journal_id', v_journal.id,
      'journal_number', v_journal.journal_number
    ),
    jsonb_build_object(
      'reason', trim(p_reason), 'total', v_new_total,
      'lines', v_new_lines, 'journal_id', v_journal.id,
      'journal_number', v_journal.journal_number,
      'journal_reversal_created', false
    )
  );
end;
$function$;

create or replace function public.edit_posted_sales_invoice(
  p_invoice_id uuid,
  p_lines jsonb,
  p_reason text
) returns void
language sql
set search_path = public, private, pg_temp
as $function$
  select private.edit_posted_sales_invoice_impl($1, $2, $3);
$function$;

revoke all on function private.edit_posted_sales_invoice_impl(uuid, jsonb, text) from public, anon;
grant execute on function private.edit_posted_sales_invoice_impl(uuid, jsonb, text) to authenticated, service_role;
revoke all on function public.edit_posted_sales_invoice(uuid, jsonb, text) from public, anon;
grant execute on function public.edit_posted_sales_invoice(uuid, jsonb, text) to authenticated, service_role;
