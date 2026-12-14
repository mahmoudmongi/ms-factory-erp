-- FULL posted purchase invoice edit (supersedes 20261213152000 impl; the
-- FIFO guard and per-line source lock below are unchanged):
--   * header_discount_amount is now editable (null keeps the posted value;
--     changing it alone forces the reversal + rebuild path, free-line
--     allocations are re-spread net exactly as at posting);
--   * free lines (no receipt allocation, invoice without purchase order)
--     may change product, variant, unit and conversion -- validated like
--     draft creation; linked lines reject those changes with the same
--     source-document message as quantity changes;
--   * free lines may be added (payload entry without id) and removed
--     (payload entry with remove=true). Removal deletes only the line's
--     null-receipt allocations; the stock rebuild that follows is still
--     refused by the FIFO guard whenever any inbound layer of this
--     invoice was already consumed downstream.
-- The public wrapper gains p_header_discount (default null) so existing
-- six-argument callers keep working unchanged.

-- FIFO SAFETY GUARD for posted purchase invoice editing (supersedes
-- 20261213125000 impl with two additions; everything else identical):
-- 1) Quantity/price edits rebuild stock movements (delete + re-insert).
--    The FIFO trigger deletes a movement's cost layer and creates a fresh
--    full-quantity layer on re-insert, so any already-consumed portion
--    would be resurrected as phantom on-hand stock. Block the rebuild
--    when a linked layer is partially/fully consumed, or missing
--    (pre-FIFO legacy movement), before any reversal journal is created.
-- 2) The date-only path now also moves the linked layers' layer_date so
--    FIFO ordering stays consistent with the new movement_date.

-- FIX (accounting audit ACC-H02): this editor predates header discounts
-- (20261212150000). It credited AP gross of the header discount, buried
-- the difference in the largest inventory line, and rebuilt free-line
-- allocations gross. Now: payable is net of the (immutable) header
-- discount; free-line allocation unit costs are re-spread net like direct
-- creation; any remaining gross-basis difference (receipt-linked lines)
-- is credited to 4910 exactly as purchase posting does. Tiny rounding
-- differences (<=0.02) still plug into the largest inventory line.
--
-- Per-line source locking for editing a posted purchase invoice.
-- Previously v_has_linked was invoice-level: if ANY line was linked to a
-- goods receipt (or the invoice had a purchase order), changing ANY line
-- was rejected, while the frontend already locked lines individually.
-- Now the lock is evaluated per line: a line is locked when it has a
-- receipt allocation, or when the invoice belongs to a purchase order
-- (all of its lines stay locked, mirroring the UI). Free lines in a mixed
-- invoice can be edited, and their (null-receipt) allocations are rebuilt
-- with the new unit cost; linked lines keep their allocations untouched.

drop function if exists public.edit_posted_purchase_invoice(uuid,date,date,text,jsonb,text);
drop function if exists private.edit_posted_purchase_invoice_impl(uuid,date,date,text,jsonb,text);

create or replace function private.edit_posted_purchase_invoice_impl(p_invoice_id uuid, p_document_date date, p_due_date date, p_notes text, p_lines jsonb, p_reason text, p_header_discount numeric default null)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.purchase_invoices%rowtype;
  v_journal public.journals%rowtype;
  v_reversal_id uuid;
  v_reversal_number text;
  v_adjusted_id uuid;
  v_adjusted_number text;
  v_ap public.chart_of_accounts%rowtype;
  v_inv public.chart_of_accounts%rowtype;
  v_kind_row record;
  v_inv_max_line uuid;
  v_inv_sum numeric := 0;
  v_base_total numeric;
  v_new_total numeric;
  v_net_total numeric;
  v_header_discount numeric;
  v_header_base numeric;
  v_diff numeric;
  v_disc public.chart_of_accounts%rowtype;
  v_old_total numeric;
  v_base_currency text;
  v_line jsonb;
  v_line_id uuid;
  v_received numeric;
  v_accepted numeric;
  v_rejected numeric;
  v_price numeric;
  v_discount numeric;
  v_old_line public.document_lines%rowtype;
  v_line_total numeric;
  v_new_lines jsonb := '[]'::jsonb;
  v_old_lines jsonb := '[]'::jsonb;
  v_line_count integer;
  v_payload_count integer;
  v_line_linked boolean := false;
  v_requested_header_discount numeric;
  v_new_product_id uuid;
  v_new_variant_id uuid;
  v_new_unit_code text;
  v_new_conversion numeric;
  v_remove_line boolean;
  v_existing_payload_count integer;
  v_removed_count integer;
  v_lines_changed boolean := false;
  v_allocated numeric := 0;
  v_period_count integer;
  v_actor uuid := auth.uid();
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the posted invoice is required' using errcode = '22023';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Invoice lines are required' using errcode = '22023';
  end if;

  select * into v_invoice
  from public.documents
  where id = p_invoice_id and document_type = 'purchase_invoice'
  for update;
  if not found then
    raise exception 'Purchase invoice not found' using errcode = 'P0002';
  end if;
  if v_invoice.status <> 'posted' then
    raise exception 'Only posted purchase invoices can be edited' using errcode = '22023';
  end if;
  if not private.has_permission('purchases.post', v_invoice.branch_id)
     or not private.has_permission('accounting.journal.create', v_invoice.branch_id)
     or not private.has_permission('accounting.journal.post', v_invoice.branch_id) then
    raise exception 'Purchase posting and journal create/post permissions are required' using errcode = '42501';
  end if;
  if p_document_date is null then
    raise exception 'Invoice date is required' using errcode = '22023';
  end if;
  if p_due_date is not null and p_due_date < p_document_date then
    raise exception 'Due date cannot be earlier than the invoice date' using errcode = '22023';
  end if;

  select * into v_meta
  from public.purchase_invoices
  where document_id = p_invoice_id
  for update;
  if not found or v_meta.journal_id is null then
    raise exception 'Posted purchase invoice journal link is missing' using errcode = '23514';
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

  if exists (
    select 1 from public.purchase_returns r
    where r.purchase_invoice_document_id = p_invoice_id
      and r.status <> 'cancelled'
  ) then
    raise exception 'This invoice has a supplier return; edit is blocked to preserve return valuation and settlement history' using errcode = '23514';
  end if;

  select count(*),
         coalesce(sum(line_total), 0),
         coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'received_quantity', received_quantity,
           'accepted_quantity', accepted_quantity, 'rejected_quantity', rejected_quantity,
           'unit_price', unit_price, 'discount_amount', discount_amount,
           'line_total', line_total
         ) order by id), '[]'::jsonb)
    into v_line_count, v_old_total, v_old_lines
  from public.document_lines
  where document_id = p_invoice_id;

  select count(*) filter (where coalesce(x->>'remove','') not in ('','false','0')),
         count(*) filter (where coalesce(x->>'remove','') in ('','false','0') and nullif(x->>'id','') is not null),
         count(distinct nullif(x->>'id','')) filter (where coalesce(x->>'remove','') in ('','false','0'))
    into v_removed_count, v_existing_payload_count, v_payload_count
  from jsonb_array_elements(p_lines) x;
  if v_existing_payload_count + v_removed_count <> v_line_count or v_payload_count <> v_existing_payload_count then
    raise exception 'Invoice lines are incomplete or duplicated; every posted line must be sent exactly once unless removed' using errcode = '22023';
  end if;
  if v_removed_count > 0 and v_existing_payload_count = 0 then
    raise exception 'A posted purchase invoice must keep at least one line' using errcode = '23514';
  end if;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    v_remove_line := coalesce((v_line->>'remove')::boolean, false);
    if v_remove_line then
      begin
        v_line_id := (v_line->>'id')::uuid;
      exception when others then
        raise exception 'Each removed line requires a valid id' using errcode = '22023';
      end;
      if v_line_id is null then
        raise exception 'Each removed line requires a valid id' using errcode = '22023';
      end if;
      select * into v_old_line
      from public.document_lines
      where id = v_line_id and document_id = p_invoice_id
      for update;
      if not found then
        raise exception 'An invoice line does not belong to this invoice' using errcode = '23514';
      end if;
      if v_meta.purchase_order_id is not null or exists (
        select 1 from public.purchase_invoice_allocations a
        where a.invoice_line_id = v_line_id and a.receipt_line_id is not null
      ) then
        raise exception 'This invoice line is linked to a goods receipt or purchase order; edit the source document instead' using errcode = '23514';
      end if;
      delete from public.purchase_invoice_allocations
      where invoice_line_id = v_line_id and receipt_line_id is null;
      delete from public.document_lines where id = v_line_id;
      v_new_lines := v_new_lines || jsonb_build_array(jsonb_build_object(
        'id', v_line_id, 'removed', true, 'line_total', v_old_line.line_total
      ));
      v_lines_changed := true;
      continue;
    end if;

    begin
      v_line_id := (v_line->>'id')::uuid;
      v_received := (v_line->>'received_quantity')::numeric;
      v_accepted := (v_line->>'accepted_quantity')::numeric;
      v_rejected := (v_line->>'rejected_quantity')::numeric;
      v_price := (v_line->>'unit_price')::numeric;
      v_discount := (v_line->>'discount_amount')::numeric;
    exception when others then
      raise exception 'Each line requires valid quantities, unit price and discount' using errcode = '22023';
    end;

    select * into v_old_line
    from public.document_lines
    where id = v_line_id and document_id = p_invoice_id
    for update;
    if not found then
      if v_line_id is not null then
        raise exception 'An invoice line does not belong to this invoice' using errcode = '23514';
      end if;
      -- New free line (payload entry without id). Only direct invoices may
      -- gain lines; the FIFO guard below still protects the rebuild.
      if v_meta.purchase_order_id is not null then
        raise exception 'Lines cannot be added to an invoice linked to a purchase order; edit the source document instead' using errcode = '23514';
      end if;
      begin
        v_new_product_id := nullif(v_line->>'product_id','')::uuid;
        v_new_variant_id := nullif(v_line->>'variant_id','')::uuid;
        v_new_unit_code := nullif(v_line->>'unit_code','');
        v_new_conversion := (v_line->>'conversion_to_base')::numeric;
      exception when others then
        raise exception 'A new line requires a valid product, variant, unit and conversion' using errcode = '22023';
      end;
      if v_received is null or v_accepted is null or v_rejected is null
         or v_received <= 0 or v_accepted < 0 or v_rejected < 0
         or abs(v_accepted + v_rejected - v_received) > 0.000001 then
        raise exception 'Received quantity must equal accepted plus rejected and stay positive' using errcode = '22023';
      end if;
      if v_price is null or v_discount is null or v_price < 0 or v_discount < 0
         or v_discount > v_accepted * v_price
         or (v_accepted = 0 and v_discount <> 0)
         or (v_accepted > 0 and v_accepted * v_price - v_discount <= 0) then
        raise exception 'Unit price, discount or accepted quantity is invalid for a new line' using errcode = '22023';
      end if;
      if v_new_product_id is null or v_new_unit_code is null or v_new_conversion is null or v_new_conversion <= 0
         or not exists (select 1 from public.products p where p.id = v_new_product_id and p.organization_id = v_invoice.organization_id and p.is_active) then
        raise exception 'A new line requires an active product in this organization with a unit and conversion' using errcode = '22023';
      end if;
      if v_new_variant_id is not null and not exists (
        select 1 from public.product_variants pv where pv.id = v_new_variant_id and pv.product_id = v_new_product_id
      ) then
        raise exception 'Invoice line variant does not belong to its product' using errcode = '22023';
      end if;
      v_line_total := round(v_accepted * v_price - v_discount, 2);
      insert into public.document_lines(
        document_id, product_id, variant_id, quantity, unit_price, discount_amount, line_total,
        received_quantity, accepted_quantity, rejected_quantity, unit_code, conversion_to_base
      ) values (
        p_invoice_id, v_new_product_id, v_new_variant_id,
        case when v_accepted > 0 then v_accepted else v_received end,
        v_price, v_discount, v_line_total,
        v_received, v_accepted, v_rejected, v_new_unit_code, v_new_conversion
      ) returning id into v_line_id;
      if v_accepted > 0 then
        insert into public.purchase_invoice_allocations(
          invoice_line_id, receipt_line_id, quantity, unit_cost, unit_code, conversion_to_base
        ) values (
          v_line_id, null, v_accepted,
          round((v_line_total / (v_accepted * v_new_conversion)) * v_invoice.exchange_rate, 6),
          v_new_unit_code, v_new_conversion
        );
      end if;
      v_new_lines := v_new_lines || jsonb_build_array(jsonb_build_object(
        'id', v_line_id, 'received_quantity', v_received,
        'accepted_quantity', v_accepted, 'rejected_quantity', v_rejected,
        'unit_price', v_price, 'discount_amount', v_discount,
        'line_total', v_line_total, 'product_id', v_new_product_id,
        'variant_id', v_new_variant_id
      ));
      v_lines_changed := true;
      continue;
    end if;

    v_line_linked := v_meta.purchase_order_id is not null or exists (
      select 1 from public.purchase_invoice_allocations a
      where a.invoice_line_id = v_line_id and a.receipt_line_id is not null
    );

    begin
      v_new_product_id := case when v_line ? 'product_id' then nullif(v_line->>'product_id','')::uuid else v_old_line.product_id end;
      v_new_variant_id := case when v_line ? 'variant_id' then nullif(v_line->>'variant_id','')::uuid else v_old_line.variant_id end;
      v_new_unit_code := case when v_line ? 'unit_code' then nullif(v_line->>'unit_code','') else v_old_line.unit_code end;
      v_new_conversion := case when v_line ? 'conversion_to_base' then (v_line->>'conversion_to_base')::numeric else v_old_line.conversion_to_base end;
    exception when others then
      raise exception 'Each line requires a valid product, variant, unit and conversion' using errcode = '22023';
    end;
    if v_new_product_id is null or v_new_unit_code is null or v_new_conversion is null or v_new_conversion <= 0 then
      raise exception 'Invoice line unit configuration is incomplete' using errcode = '23514';
    end if;
    if (v_new_product_id is distinct from v_old_line.product_id or v_new_variant_id is distinct from v_old_line.variant_id)
       and not exists (select 1 from public.products p where p.id = v_new_product_id and p.organization_id = v_invoice.organization_id and p.is_active) then
      raise exception 'A changed line requires an active product in this organization' using errcode = '22023';
    end if;
    if v_new_variant_id is not null
       and (v_new_product_id is distinct from v_old_line.product_id or v_new_variant_id is distinct from v_old_line.variant_id)
       and not exists (select 1 from public.product_variants pv where pv.id = v_new_variant_id and pv.product_id = v_new_product_id) then
      raise exception 'Invoice line variant does not belong to its product' using errcode = '22023';
    end if;

    if v_received is null or v_accepted is null or v_rejected is null
       or v_received <= 0 or v_accepted < 0 or v_rejected < 0
       or abs(v_accepted + v_rejected - v_received) > 0.000001 then
      raise exception 'Received quantity must equal accepted plus rejected and stay positive' using errcode = '22023';
    end if;
    if v_price is null or v_discount is null or v_price < 0 or v_discount < 0
       or v_discount > v_accepted * v_price
       or (v_accepted = 0 and v_discount <> 0)
       or (v_accepted > 0 and v_accepted * v_price - v_discount <= 0) then
      raise exception 'Unit price, discount or accepted quantity is invalid for invoice line %', v_line_id using errcode = '22023';
    end if;

    if v_line_linked and (
         v_received is distinct from coalesce(v_old_line.received_quantity, v_old_line.quantity)
         or v_accepted is distinct from coalesce(v_old_line.accepted_quantity, v_old_line.quantity)
         or v_rejected is distinct from coalesce(v_old_line.rejected_quantity, 0)
         or v_price is distinct from v_old_line.unit_price
         or v_discount is distinct from v_old_line.discount_amount
         or v_new_product_id is distinct from v_old_line.product_id
         or v_new_variant_id is distinct from v_old_line.variant_id
         or v_new_unit_code is distinct from v_old_line.unit_code
         or v_new_conversion is distinct from v_old_line.conversion_to_base
       ) then
      raise exception 'This invoice line is linked to a goods receipt or purchase order; edit the source document instead' using errcode = '23514';
    end if;
    if v_received is distinct from coalesce(v_old_line.received_quantity, v_old_line.quantity)
       or v_accepted is distinct from coalesce(v_old_line.accepted_quantity, v_old_line.quantity)
       or v_rejected is distinct from coalesce(v_old_line.rejected_quantity, 0)
       or v_price is distinct from v_old_line.unit_price
       or v_discount is distinct from v_old_line.discount_amount
       or v_new_product_id is distinct from v_old_line.product_id
       or v_new_variant_id is distinct from v_old_line.variant_id
       or v_new_unit_code is distinct from v_old_line.unit_code
       or v_new_conversion is distinct from v_old_line.conversion_to_base then
      v_lines_changed := true;
    end if;

    v_line_total := round(v_accepted * v_price - v_discount, 2);
    update public.document_lines
       set quantity = case when v_accepted > 0 then v_accepted else v_received end,
           product_id = v_new_product_id,
           variant_id = v_new_variant_id,
           unit_code = v_new_unit_code,
           conversion_to_base = v_new_conversion,
           unit_price = v_price,
           discount_amount = v_discount,
           line_total = v_line_total,
           received_quantity = v_received,
           accepted_quantity = v_accepted,
           rejected_quantity = v_rejected
     where id = v_line_id;

    if not v_line_linked then
      if v_new_unit_code is null or v_new_conversion is null then
        raise exception 'Invoice line unit configuration is incomplete' using errcode = '23514';
      end if;
      delete from public.purchase_invoice_allocations
      where invoice_line_id = v_line_id and receipt_line_id is null;
      if v_accepted > 0 then
        insert into public.purchase_invoice_allocations(
          invoice_line_id, receipt_line_id, quantity, unit_cost, unit_code, conversion_to_base
        ) values (
          v_line_id, null, v_accepted,
          round((v_line_total / (v_accepted * v_new_conversion)) * v_invoice.exchange_rate, 6),
          v_new_unit_code, v_new_conversion
        );
      end if;
    end if;

    v_new_lines := v_new_lines || jsonb_build_array(jsonb_build_object(
      'id', v_line_id, 'received_quantity', v_received,
      'accepted_quantity', v_accepted, 'rejected_quantity', v_rejected,
      'unit_price', v_price, 'discount_amount', v_discount,
      'line_total', v_line_total, 'product_id', v_new_product_id,
      'variant_id', v_new_variant_id
    ));
  end loop;

  select coalesce(sum(line_total), 0) into v_new_total
  from public.document_lines where document_id = p_invoice_id;
  if v_new_total <= 0 then
    raise exception 'Invoice total must remain positive' using errcode = '23514';
  end if;

  -- The payable is net of the header discount, exactly as at posting
  -- (editable via p_header_discount; null keeps the posted value).
  -- Free-line allocations rebuilt above are
  -- gross; re-spread the discount into their unit costs (mirrors direct
  -- creation) so stock stays valued net. Receipt-linked lines keep their
  -- gross receipt costs; the difference is credited to 4910 below.
  v_requested_header_discount := case when p_header_discount is null
    then coalesce(v_invoice.header_discount_amount, 0) else p_header_discount end;
  v_header_discount := round(v_requested_header_discount, 2);
  if p_header_discount is not null
     and v_header_discount is distinct from round(coalesce(v_invoice.header_discount_amount, 0), 2) then
    v_lines_changed := true;
  end if;
  if v_header_discount < 0 or v_header_discount >= v_new_total then
    raise exception 'Purchase invoice header discount is invalid against the revised total' using errcode = '23514';
  end if;
  v_net_total := v_new_total - v_header_discount;
  if v_header_discount > 0 then
    update public.purchase_invoice_allocations a
       set unit_cost = round(a.unit_cost * ((v_new_total - v_header_discount) / v_new_total), 6)
     where a.receipt_line_id is null and a.unit_cost is not null
       and a.invoice_line_id in (select id from public.document_lines where document_id = p_invoice_id);
  end if;

  select coalesce(sum(a.allocated_amount), 0) into v_allocated
  from public.cash_document_allocations a
  join public.cash_documents c on c.id = a.cash_document_id
  where a.invoice_document_id = p_invoice_id
    and c.status <> 'cancelled';
  if v_allocated > v_net_total + 0.005 then
    raise exception 'Posted or reserved supplier payments exceed the revised invoice total' using errcode = '23514';
  end if;

  if p_document_date is distinct from v_invoice.document_date then
    perform fp.id from public.financial_periods fp
    where fp.organization_id = v_invoice.organization_id
      and p_document_date between fp.start_date and fp.end_date
    for share;
    select count(*) into v_period_count
    from public.financial_periods fp
    where fp.organization_id = v_invoice.organization_id
      and p_document_date between fp.start_date and fp.end_date
      and fp.status = 'open';
    if v_period_count <> 1 then
      raise exception 'Invoice date must belong to exactly one open financial period' using errcode = '23514';
    end if;
  end if;

  if not v_lines_changed then
    update public.documents
       set document_date = p_document_date,
           due_date = p_due_date,
           notes = nullif(trim(p_notes), '')
     where id = p_invoice_id;
    if p_document_date is distinct from v_invoice.document_date then
      update public.stock_movements
         set movement_date = p_document_date::timestamptz
       where source_document_id = p_invoice_id and movement_type = 'purchase_invoice';
      update public.stock_cost_layers
         set layer_date = p_document_date
       where source_movement_id in (
         select id from public.stock_movements
         where source_document_id = p_invoice_id and movement_type = 'purchase_invoice'
       );
    end if;
    insert into public.audit_log(
      organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data
    ) values (
      v_invoice.organization_id, v_invoice.branch_id, v_actor,
      'purchase_invoice.details.updated', 'documents', p_invoice_id,
      jsonb_build_object('document_date', v_invoice.document_date, 'due_date', v_invoice.due_date, 'notes', v_invoice.notes),
      jsonb_build_object('document_date', p_document_date, 'due_date', p_due_date, 'notes', nullif(trim(p_notes), ''), 'reason', trim(p_reason))
    );
    return;
  end if;

  -- FIFO safety: refuse to rebuild movements whose inbound layer was
  -- already (partially) consumed downstream, or that have no linked
  -- layer (pre-FIFO legacy). Rebuilding would resurrect consumed stock.
  if exists (
    select 1
    from public.stock_movements m
    left join public.stock_cost_layers l
      on l.source_movement_id = m.id
    where m.source_document_id = p_invoice_id
      and m.movement_type = 'purchase_invoice'
      and m.quantity_in > 0
    group by m.id, m.quantity_in
    having count(l.id) = 0
        or coalesce(sum(l.quantity_remaining), 0) < m.quantity_in - 0.0005
  ) then
    raise exception 'Part of this purchase quantity was already consumed from stock (FIFO); editing quantities or prices would corrupt inventory valuation. Correct it with a purchase return or a compensating document instead.' using errcode = '23514';
  end if;

  perform fp.id from public.financial_periods fp
  where fp.organization_id = v_invoice.organization_id
    and current_date between fp.start_date and fp.end_date
  for share;
  select count(*) into v_period_count
  from public.financial_periods fp
  where fp.organization_id = v_invoice.organization_id
    and current_date between fp.start_date and fp.end_date
    and fp.status = 'open';
  if v_period_count <> 1 then
    raise exception 'The edit date must belong to exactly one open financial period' using errcode = '23514';
  end if;

  if v_meta.warehouse_id is null then
    raise exception 'Direct purchase invoice requires an active receiving warehouse in its branch' using errcode = '23514';
  end if;
  select base_currency into v_base_currency
  from public.organizations where id = v_invoice.organization_id;

  v_base_total := round(v_net_total * v_invoice.exchange_rate, 2);

  v_reversal_number := 'REV-' || to_char(current_date, 'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.journals(
    organization_id, branch_id, journal_number, journal_date, description,
    status, created_by, reversal_of
  ) values (
    v_invoice.organization_id, v_invoice.branch_id, v_reversal_number, current_date,
    'Reversal of ' || v_journal.journal_number || ' — ' || trim(p_reason),
    'draft', v_actor, v_journal.id
  ) returning id into v_reversal_id;

  insert into public.journal_lines(
    journal_id, account_code, account_id, cost_center_id, description,
    debit, credit, currency_code, exchange_rate
  )
  select v_reversal_id, ca.account_code, jl.account_id, jl.cost_center_id,
         'Reversal: ' || coalesce(jl.description, v_journal.description, v_journal.journal_number),
         jl.credit, jl.debit, jl.currency_code, jl.exchange_rate
  from public.journal_lines jl
  join public.chart_of_accounts ca on ca.id = jl.account_id
  where jl.journal_id = v_journal.id
    and ca.organization_id = v_journal.organization_id;
  if (select count(*) from public.journal_lines where journal_id = v_reversal_id) < 2 then
    raise exception 'The original journal has no reversible lines' using errcode = '23514';
  end if;
  perform private.post_journal_impl(v_reversal_id);

  select * into v_ap
  from public.chart_of_accounts
  where organization_id = v_invoice.organization_id and account_code = '2100'
    and is_active and allow_posting;
  if not found then
    raise exception 'Accounts Payable account 2100 is not configured' using errcode = '23514';
  end if;

  v_adjusted_number := 'PI-JV-' || v_invoice.document_number || '-ADJ-'
    || to_char(current_date, 'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  insert into public.journals(
    organization_id, branch_id, journal_number, journal_date, description,
    status, created_by
  ) values (
    v_invoice.organization_id, v_invoice.branch_id, v_adjusted_number, current_date,
    'Adjusted supplier invoice ' || v_invoice.document_number || ' — ' || trim(p_reason),
    'draft', v_actor
  ) returning id into v_adjusted_id;

  for v_kind_row in
    select case p.product_kind
             when 'finished_good' then '1320'
             when 'purchased_good' then '1330'
             else '1300'
           end as account_code,
           sum(a.quantity * coalesce(a.conversion_to_base, il.conversion_to_base, 1)
               * coalesce(a.unit_cost, rl.unit_cost)) as amount
    from public.purchase_invoice_allocations a
    join public.document_lines il on il.id = a.invoice_line_id
    left join public.purchase_receipt_lines rl on rl.id = a.receipt_line_id
    join public.products p on p.id = coalesce(rl.product_id, il.product_id)
    where il.document_id = p_invoice_id
    group by 1
  loop
    select * into v_inv
    from public.chart_of_accounts
    where organization_id = v_invoice.organization_id and account_code = v_kind_row.account_code
      and is_active and allow_posting;
    if not found then
      raise exception 'Inventory account % is not configured', v_kind_row.account_code using errcode = '23514';
    end if;
    insert into public.journal_lines(
      journal_id, account_code, account_id, description, debit, credit, currency_code, exchange_rate
    ) values (
      v_adjusted_id, v_inv.account_code, v_inv.id, 'Adjusted inventory received',
      round(v_kind_row.amount, 2), 0, v_base_currency, 1
    );
  end loop;

  select coalesce(sum(debit), 0) into v_inv_sum
  from public.journal_lines where journal_id = v_adjusted_id and credit = 0;
  if not exists (
    select 1 from public.journal_lines
    where journal_id = v_adjusted_id and debit > 0
  ) then
    raise exception 'Adjusted inventory value is invalid' using errcode = '23514';
  end if;
  -- Inventory above the net payable by (up to) the header discount means
  -- part of the stock is valued gross: credit the difference to 4910,
  -- exactly as purchase posting does. Tiny rounding differences plug
  -- into the largest inventory line; anything larger is a real variance.
  v_diff := round(v_inv_sum - v_base_total, 2);
  v_header_base := round(v_header_discount * v_invoice.exchange_rate, 2);
  if v_diff > 0.005 and v_header_base > 0.005 and v_diff <= v_header_base + 0.02 then
    select * into v_disc
    from public.chart_of_accounts
    where organization_id = v_invoice.organization_id and account_code = '4910'
      and is_active and allow_posting;
    if not found then
      raise exception 'Purchase Discounts Received account 4910 is not configured' using errcode = '23514';
    end if;
    insert into public.journal_lines(
      journal_id, account_code, account_id, description, debit, credit, currency_code, exchange_rate
    ) values (
      v_adjusted_id, v_disc.account_code, v_disc.id, 'Purchase discounts received (adjusted)',
      0, v_diff, v_base_currency, 1
    );
  elsif abs(v_diff) <= 0.02 then
    if v_diff <> 0 then
      select id into v_inv_max_line
      from public.journal_lines
      where journal_id = v_adjusted_id and debit > 0
      order by debit desc, id limit 1;
      update public.journal_lines
         set debit = debit - v_diff
       where id = v_inv_max_line;
    end if;
  else
    raise exception 'Adjusted inventory value differs from the revised payable by more than the header discount; resolve price variance before posting' using errcode = '23514';
  end if;
  insert into public.journal_lines(
    journal_id, account_code, account_id, description, debit, credit, currency_code, exchange_rate
  ) values (
    v_adjusted_id, v_ap.account_code, v_ap.id, 'Accounts payable (adjusted)',
    0, v_base_total, v_base_currency, 1
  );
  perform private.post_journal_impl(v_adjusted_id);

  delete from public.stock_movements
  where source_document_id = p_invoice_id and movement_type = 'purchase_invoice';
  insert into public.stock_movements(
    organization_id, branch_id, warehouse_id, product_id, variant_id, movement_date,
    movement_type, quantity_in, quantity_out, unit_cost, source_document_id, created_by,
    entered_quantity, unit_code, conversion_to_base, journal_id
  )
  select v_invoice.organization_id, v_invoice.branch_id, v_meta.warehouse_id,
         coalesce(rl.product_id, il.product_id), coalesce(rl.variant_id, il.variant_id),
         p_document_date::timestamptz, 'purchase_invoice',
         a.quantity * coalesce(a.conversion_to_base, il.conversion_to_base, 1), 0,
         coalesce(a.unit_cost, rl.unit_cost), p_invoice_id, v_actor,
         a.quantity, coalesce(a.unit_code, il.unit_code),
         coalesce(a.conversion_to_base, il.conversion_to_base, 1), v_adjusted_id
  from public.purchase_invoice_allocations a
  join public.document_lines il on il.id = a.invoice_line_id
  left join public.purchase_receipt_lines rl on rl.id = a.receipt_line_id
  where il.document_id = p_invoice_id and a.quantity > 0;

  update public.purchase_invoices
     set journal_id = v_adjusted_id
   where document_id = p_invoice_id;
  update public.documents
     set document_date = p_document_date,
         due_date = p_due_date,
         notes = nullif(trim(p_notes), ''),
         header_discount_amount = v_header_discount
   where id = p_invoice_id;

  insert into public.audit_log(
    organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    v_invoice.organization_id, v_invoice.branch_id, v_actor,
    'journal.reversed', 'journals', v_journal.id,
    jsonb_build_object('journal_number', v_journal.journal_number, 'status', 'posted'),
    jsonb_build_object('reversal_journal_id', v_reversal_id,
      'reversal_date', current_date, 'reason', trim(p_reason))
  );
  insert into public.audit_log(
    organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    v_invoice.organization_id, v_invoice.branch_id, v_actor,
    'purchase_invoice.edited_with_reversal', 'documents', p_invoice_id,
    jsonb_build_object(
      'reason', trim(p_reason), 'total', v_old_total,
      'lines', v_old_lines, 'journal_id', v_journal.id,
      'journal_number', v_journal.journal_number
    ),
    jsonb_build_object(
      'reason', trim(p_reason), 'total', v_new_total,
      'net_total', v_net_total, 'header_discount', v_header_discount,
      'lines', v_new_lines, 'journal_id', v_adjusted_id,
      'journal_number', v_adjusted_number,
      'reversal_journal_id', v_reversal_id,
      'reversal_date', current_date,
      'journal_reversal_created', true,
      'stock_movements_rebuilt', true
    )
  );
end;
$function$;

create or replace function public.edit_posted_purchase_invoice(
  p_invoice_id uuid,
  p_document_date date,
  p_due_date date,
  p_notes text,
  p_lines jsonb,
  p_reason text,
  p_header_discount numeric default null
) returns void
language sql
security invoker
set search_path = ''
as $function$
  select private.edit_posted_purchase_invoice_impl($1, $2, $3, $4, $5, $6, $7);
$function$;

revoke all on function private.edit_posted_purchase_invoice_impl(uuid,date,date,text,jsonb,text,numeric) from public, anon;
grant execute on function private.edit_posted_purchase_invoice_impl(uuid,date,date,text,jsonb,text,numeric) to authenticated, service_role;
revoke all on function public.edit_posted_purchase_invoice(uuid,date,date,text,jsonb,text,numeric) from public, anon;
grant execute on function public.edit_posted_purchase_invoice(uuid,date,date,text,jsonb,text,numeric) to authenticated, service_role;
