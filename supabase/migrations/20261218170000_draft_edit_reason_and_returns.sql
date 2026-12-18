-- Reasoned edits for draft returns and draft document lines.
--
-- Draft returns were read-only in the UI: no RPC existed to correct a draft
-- after creation. This adds guarded edit RPCs that only touch draft headers
-- and lines, re-check branch permissions and the invoiced quantity still
-- available for the allocation (excluding the draft being edited), recompute
-- line/header totals, and record an audit row with the reason and before/after
-- snapshots. Posted/cancelled returns remain immutable here.
--
-- Trade-order and invoice draft line RPCs are kept unchanged for backwards
-- compatibility; new *_with_reason wrappers add the shared reason field and
-- the same audit trail used by the document detail edit UI.

create or replace function private.edit_draft_sales_return_impl(
  p_return_id uuid, p_return_date date, p_reason text, p_notes text, p_lines jsonb
) returns void
language plpgsql security definer set search_path = 'public','private','pg_temp'
as $function$
declare
  v_return public.sales_returns%rowtype;
  v_line jsonb;
  v_row public.sales_return_lines%rowtype;
  v_alloc record;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_qty numeric; v_accepted numeric; v_rejected numeric; v_reserved numeric; v_total numeric;
  v_before jsonb; v_after jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if v_reason = '' or length(v_reason) > 500 then
    raise exception 'A reason of at most 500 characters is required' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Return lines are required' using errcode = '22023';
  end if;

  select * into v_return from public.sales_returns where id = p_return_id for update;
  if not found then raise exception 'Sales return not found' using errcode = 'P0002'; end if;
  if v_return.status <> 'draft' then raise exception 'Only draft sales returns can be edited' using errcode = '23514'; end if;
  if not private.has_permission('sales.manage', v_return.branch_id)
     or not private.has_permission('inventory.move', v_return.branch_id) then
    raise exception 'Sales and inventory permissions are required to edit a return' using errcode = '42501';
  end if;
  if jsonb_array_length(p_lines) <>
     (select count(*) from public.sales_return_lines where sales_return_id = p_return_id)
     or (select count(distinct (value->>'id')) from jsonb_array_elements(p_lines)) <> jsonb_array_length(p_lines) then
    raise exception 'All return lines must be supplied exactly once' using errcode = '22023';
  end if;

  select jsonb_build_object(
    'return_date', v_return.return_date, 'reason', v_return.reason, 'notes', v_return.notes,
    'lines', (select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]'::jsonb)
              from public.sales_return_lines l where l.sales_return_id = p_return_id)
  ) into v_before;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    select * into v_row from public.sales_return_lines
      where id = (v_line->>'id')::uuid and sales_return_id = p_return_id for update;
    if not found then raise exception 'Return line does not belong to this draft' using errcode = '22023'; end if;

    select a.quantity as allocated_quantity into v_alloc
      from public.sales_invoice_allocations a where a.id = v_row.sales_invoice_allocation_id;
    if not found then raise exception 'Original invoice allocation is missing' using errcode = '23514'; end if;

    v_qty := coalesce((v_line->>'returned_quantity')::numeric, 0);
    v_accepted := coalesce((v_line->>'accepted_quantity')::numeric, 0);
    v_rejected := coalesce((v_line->>'rejected_quantity')::numeric, 0);
    if v_qty <= 0 or v_accepted < 0 or v_rejected < 0 or v_accepted + v_rejected <> v_qty then
      raise exception 'Returned quantity must equal accepted plus rejected quantities' using errcode = '23514';
    end if;
    if v_accepted > 0 and v_row.unit_cost is null then
      raise exception 'Original delivery cost is unavailable for accepted returned goods' using errcode = '23514';
    end if;
    select coalesce(sum(rl.returned_quantity), 0) into v_reserved
      from public.sales_return_lines rl join public.sales_returns rh on rh.id = rl.sales_return_id
      where rl.sales_invoice_allocation_id = v_row.sales_invoice_allocation_id
        and rh.status in ('draft','posted') and rh.id <> p_return_id;
    if v_reserved + v_qty > v_alloc.allocated_quantity then
      raise exception 'Sales return exceeds the quantity available for this line (available %, requested %)',
        v_alloc.allocated_quantity - v_reserved, v_qty using errcode = '23514';
    end if;

    update public.sales_return_lines
      set returned_quantity = v_qty, accepted_quantity = v_accepted, rejected_quantity = v_rejected,
          line_total = round(v_qty * v_row.unit_price, 2),
          notes = coalesce(v_line->>'notes', v_row.notes)
      where id = v_row.id;
  end loop;

  update public.sales_returns
    set return_date = coalesce(p_return_date, return_date),
        reason = v_reason, notes = coalesce(p_notes, notes),
        total_amount = (select coalesce(sum(line_total), 0) from public.sales_return_lines where sales_return_id = p_return_id)
    where id = p_return_id;

  select jsonb_build_object(
    'return_date', r.return_date, 'reason', r.reason, 'notes', r.notes,
    'lines', (select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]'::jsonb)
              from public.sales_return_lines l where l.sales_return_id = r.id)
  ) into v_after from public.sales_returns r where r.id = p_return_id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_return.organization_id, v_return.branch_id, auth.uid(), 'sales_return.edited', 'sales_returns', p_return_id,
          v_before, v_after || jsonb_build_object('reason', v_reason));
end
$function$;

create or replace function public.edit_draft_sales_return(
  p_return_id uuid, p_return_date date, p_reason text, p_notes text, p_lines jsonb
) returns void
language plpgsql security definer set search_path = 'public','private','pg_temp'
as $function$
begin
  perform private.edit_draft_sales_return_impl(p_return_id, p_return_date, p_reason, p_notes, p_lines);
end
$function$;

revoke all on function public.edit_draft_sales_return(uuid,date,text,text,jsonb) from public, anon;
grant execute on function public.edit_draft_sales_return(uuid,date,text,text,jsonb) to authenticated;

create or replace function private.edit_draft_purchase_return_impl(
  p_return_id uuid, p_return_date date, p_reason text, p_notes text, p_lines jsonb
) returns void
language plpgsql security definer set search_path = 'public','private','pg_temp'
as $function$
declare
  v_return public.purchase_returns%rowtype;
  v_line jsonb;
  v_row public.purchase_return_lines%rowtype;
  v_alloc record;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_qty numeric; v_reserved numeric; v_total numeric;
  v_before jsonb; v_after jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if v_reason = '' or length(v_reason) > 500 then
    raise exception 'A reason of at most 500 characters is required' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Return lines are required' using errcode = '22023';
  end if;

  select * into v_return from public.purchase_returns where id = p_return_id for update;
  if not found then raise exception 'Purchase return not found' using errcode = 'P0002'; end if;
  if v_return.status <> 'draft' then raise exception 'Only draft purchase returns can be edited' using errcode = '23514'; end if;
  if not private.has_permission('purchases.manage', v_return.branch_id)
     or not private.has_permission('inventory.move', v_return.branch_id) then
    raise exception 'Purchasing and inventory permissions are required to edit a return' using errcode = '42501';
  end if;
  if jsonb_array_length(p_lines) <>
     (select count(*) from public.purchase_return_lines where purchase_return_id = p_return_id)
     or (select count(distinct (value->>'id')) from jsonb_array_elements(p_lines)) <> jsonb_array_length(p_lines) then
    raise exception 'All return lines must be supplied exactly once' using errcode = '22023';
  end if;

  select jsonb_build_object(
    'return_date', v_return.return_date, 'reason', v_return.reason, 'notes', v_return.notes,
    'lines', (select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]'::jsonb)
              from public.purchase_return_lines l where l.purchase_return_id = p_return_id)
  ) into v_before;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    select * into v_row from public.purchase_return_lines
      where id = (v_line->>'id')::uuid and purchase_return_id = p_return_id for update;
    if not found then raise exception 'Return line does not belong to this draft' using errcode = '22023'; end if;

    select a.quantity as allocated_quantity into v_alloc
      from public.purchase_invoice_allocations a where a.id = v_row.purchase_invoice_allocation_id;
    if not found then raise exception 'Original invoice allocation is missing' using errcode = '23514'; end if;

    v_qty := coalesce((v_line->>'returned_quantity')::numeric, 0);
    if v_qty <= 0 then raise exception 'Purchase return quantity must be positive' using errcode = '23514'; end if;
    select coalesce(sum(rl.returned_quantity), 0) into v_reserved
      from public.purchase_return_lines rl join public.purchase_returns rh on rh.id = rl.purchase_return_id
      where rl.purchase_invoice_allocation_id = v_row.purchase_invoice_allocation_id
        and rh.status in ('draft','posted') and rh.id <> p_return_id;
    if v_reserved + v_qty > v_alloc.allocated_quantity then
      raise exception 'Purchase return exceeds the quantity available for this line (available %, requested %)',
        v_alloc.allocated_quantity - v_reserved, v_qty using errcode = '23514';
    end if;

    update public.purchase_return_lines
      set returned_quantity = v_qty,
          base_quantity = round(v_qty * v_row.conversion_to_base, 6),
          line_total = round(v_qty * v_row.unit_price, 2),
          notes = coalesce(v_line->>'notes', v_row.notes)
      where id = v_row.id;
  end loop;

  update public.purchase_returns
    set return_date = coalesce(p_return_date, return_date),
        reason = v_reason, notes = coalesce(p_notes, notes),
        total_amount = (select coalesce(sum(line_total), 0) from public.purchase_return_lines where purchase_return_id = p_return_id)
    where id = p_return_id;

  select jsonb_build_object(
    'return_date', r.return_date, 'reason', r.reason, 'notes', r.notes,
    'lines', (select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]'::jsonb)
              from public.purchase_return_lines l where l.purchase_return_id = r.id)
  ) into v_after from public.purchase_returns r where r.id = p_return_id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_return.organization_id, v_return.branch_id, auth.uid(), 'purchase_return.edited', 'purchase_returns', p_return_id,
          v_before, v_after || jsonb_build_object('reason', v_reason));
end
$function$;

create or replace function public.edit_draft_purchase_return(
  p_return_id uuid, p_return_date date, p_reason text, p_notes text, p_lines jsonb
) returns void
language plpgsql security definer set search_path = 'public','private','pg_temp'
as $function$
begin
  perform private.edit_draft_purchase_return_impl(p_return_id, p_return_date, p_reason, p_notes, p_lines);
end
$function$;

revoke all on function public.edit_draft_purchase_return(uuid,date,text,text,jsonb) from public, anon;
grant execute on function public.edit_draft_purchase_return(uuid,date,text,text,jsonb) to authenticated;

-- Reasoned variants for draft trade-order lines. The original RPC stays
-- intact; the wrapper audits before/after with a single shared reason.
create or replace function public.update_draft_trade_document_line_with_reason(
  p_document_id uuid, p_line_id uuid, p_product_id uuid, p_variant_id uuid,
  p_quantity numeric, p_unit_price numeric, p_discount_amount numeric, p_reason text
) returns void
language plpgsql security definer set search_path = 'public','private','pg_temp'
as $function$
declare
  v_doc public.documents%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_before jsonb; v_after jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if v_reason = '' or length(v_reason) > 500 then
    raise exception 'A reason of at most 500 characters is required' using errcode = '22023';
  end if;
  select * into v_doc from public.documents where id = p_document_id for share;
  if not found then raise exception 'Trade order not found' using errcode = 'P0002'; end if;
  select to_jsonb(l) into v_before from public.document_lines l
    where l.id = p_line_id and l.document_id = p_document_id;
  if v_before is null then raise exception 'Trade order line not found' using errcode = 'P0002'; end if;

  perform private.update_draft_trade_document_line(
    p_document_id, p_line_id, p_product_id, p_variant_id, p_quantity, p_unit_price, p_discount_amount);

  select to_jsonb(l) into v_after from public.document_lines l where l.id = p_line_id;
  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_doc.organization_id, v_doc.branch_id, auth.uid(), 'trade_order.line_edited', 'document_lines', p_line_id,
          v_before, v_after || jsonb_build_object('reason', v_reason));
end
$function$;

revoke all on function public.update_draft_trade_document_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) from public, anon;
grant execute on function public.update_draft_trade_document_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) to authenticated;

-- Reasoned variants for draft invoice lines (sales and purchase).
create or replace function public.update_draft_invoice_line_with_reason(
  p_invoice_id uuid, p_line_id uuid, p_product_id uuid, p_variant_id uuid,
  p_quantity numeric, p_unit_price numeric, p_discount_amount numeric,
  p_unit_code text, p_conversion_to_base numeric,
  p_received_quantity numeric, p_accepted_quantity numeric, p_rejected_quantity numeric,
  p_reason text
) returns void
language plpgsql security definer set search_path = 'public','private','pg_temp'
as $function$
declare
  v_doc public.documents%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_before jsonb; v_after jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if v_reason = '' or length(v_reason) > 500 then
    raise exception 'A reason of at most 500 characters is required' using errcode = '22023';
  end if;
  select * into v_doc from public.documents where id = p_invoice_id for share;
  if not found then raise exception 'Invoice not found' using errcode = 'P0002'; end if;
  select to_jsonb(l) into v_before from public.document_lines l
    where l.id = p_line_id and l.document_id = p_invoice_id;
  if v_before is null then raise exception 'Invoice line not found' using errcode = 'P0002'; end if;

  perform private.update_draft_invoice_line(
    p_invoice_id, p_line_id, p_product_id, p_variant_id, p_quantity, p_unit_price, p_discount_amount,
    p_unit_code, p_conversion_to_base, p_received_quantity, p_accepted_quantity, p_rejected_quantity);

  select to_jsonb(l) into v_after from public.document_lines l where l.id = p_line_id;
  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_doc.organization_id, v_doc.branch_id, auth.uid(), 'invoice.line_edited', 'document_lines', p_line_id,
          v_before, v_after || jsonb_build_object('reason', v_reason));
end
$function$;

revoke all on function public.update_draft_invoice_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text) from public, anon;
grant execute on function public.update_draft_invoice_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text) to authenticated;
