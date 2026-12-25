-- Accounting fixes 2026-12-24:
--   * posted sales-invoice edit now recognises the 6120 sales-discount account
--     introduced by 20261223145500 (it only knew the retired 4110 line) and
--     derives the discount as gross-net so reversal+replacement stays balanced.
--     Tax-bearing sales invoices are refused instead of copying stale VAT lines.
--   * posted purchase-invoice edit (the 20261213160000 version, which already
--     supports header discounts, 4910 and the FIFO consumed-layer guard) now
--     refuses input-VAT and capitalised-freight invoices, which its rebuild
--     cannot represent.

create or replace function private.edit_posted_sales_invoice_impl(
  p_invoice_id uuid,
  p_lines jsonb,
  p_reason text,
  p_header_discount numeric default null,
  p_document_date date default null,
  p_due_date date default null,
  p_notes text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.sales_invoices%rowtype;
  v_party public.parties%rowtype;
  v_credit_exposure numeric;
  v_invoice_exposure numeric;
  v_journal public.journals%rowtype;
  v_reversal_id uuid;
  v_reversal_number text;
  v_adjusted_id uuid;
  v_adjusted_number text;
  v_adjusted_lines jsonb;
  v_reversal_lines jsonb;
  v_old_lines jsonb;
  v_new_lines jsonb;
  v_old_total numeric;
  v_new_total numeric;
  v_net_total numeric;
  v_header_discount numeric;
  v_gross_base numeric;
  v_discounts_base numeric;
  v_has_discount_line boolean;
  v_base_total numeric;
  v_allocated numeric;
  v_posted_allocated numeric;
  v_line jsonb;
  v_line_id uuid;
  v_price numeric;
  v_discount numeric;
  v_qty numeric;
  v_line_row public.document_lines%rowtype;
  v_new_qty numeric;
  v_delta numeric;
  v_conv numeric;
  v_payload_product uuid;
  v_payload_variant uuid;
  v_alloc public.sales_invoice_allocations%rowtype;
  v_alloc_count integer;
  v_available numeric;
  v_delta_base numeric;
  v_fifo_cost numeric;
  v_delta_cost numeric;
  v_kind_delta jsonb := '{}'::jsonb;
  v_cogs_delta numeric := 0;
  v_inv_code text;
  v_product_kind text;
  v_movements jsonb := '[]'::jsonb;
  v_lock_key text;
  v_kind_entry jsonb;
  v_line_count integer;
  v_period_count integer;
  v_reversal_date date := current_date;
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
     or not private.has_permission('accounting.journal.create', v_invoice.branch_id)
     or not private.has_permission('accounting.journal.post', v_invoice.branch_id) then
    raise exception 'Sales posting and journal create/post permissions are required' using errcode = '42501';
  end if;

  select * into v_meta
  from public.sales_invoices
  where document_id = p_invoice_id
  for update;
  if not found or v_meta.journal_id is null then
    raise exception 'Posted invoice journal link is missing' using errcode = '23514';
  end if;
  select * into v_party
  from public.parties
  where id = v_invoice.party_id and organization_id = v_invoice.organization_id
  for update;
  if not found then
    raise exception 'Sales invoice customer is missing from this organization' using errcode = '23514';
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
  if (select count(*) from public.journal_lines
       where journal_id = v_journal.id and account_code = '1200') <> 1
     or (select count(*) from public.journal_lines
       where journal_id = v_journal.id and account_code = '4100') <> 1 then
    raise exception 'Original journal structure is not supported by the reversal editor' using errcode = '23514';
  end if;

  -- The correction is posted on the day of the edit, so that day's period must be open.
  perform fp.id
  from public.financial_periods fp
  where fp.organization_id = v_invoice.organization_id
    and v_reversal_date between fp.start_date and fp.end_date
  for share;
  select count(*) into v_period_count
  from public.financial_periods fp
  where fp.organization_id = v_invoice.organization_id
    and v_reversal_date between fp.start_date and fp.end_date
    and fp.status = 'open';
  if v_period_count <> 1 then
    raise exception 'The edit date must belong to exactly one open financial period' using errcode = '23514';
  end if;

  if exists (
    select 1 from public.sales_returns r
    where r.sales_invoice_document_id = p_invoice_id
      and r.status <> 'cancelled'
  ) then
    raise exception 'This invoice has a return; edit is blocked to preserve return valuation and settlement history' using errcode = '23514';
  end if;

  if p_document_date is not null and p_document_date is distinct from v_invoice.document_date then
    perform fp.id
    from public.financial_periods fp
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
  if coalesce(p_due_date, v_invoice.due_date) < coalesce(p_document_date, v_invoice.document_date) then
    raise exception 'Due date cannot be earlier than the invoice date' using errcode = '22023';
  end if;

  select coalesce(sum(a.allocated_amount), 0) into v_allocated
  from public.cash_document_allocations a
  join public.cash_documents c on c.id = a.cash_document_id
  where a.invoice_document_id = p_invoice_id
    and c.status <> 'cancelled';
  select coalesce(sum(a.allocated_amount), 0) into v_posted_allocated
  from public.cash_document_allocations a
  join public.cash_documents c on c.id = a.cash_document_id
  where a.invoice_document_id = p_invoice_id
    and c.status = 'posted' and c.document_type = 'receipt';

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
      v_payload_product := case when v_line ? 'product_id' then nullif(v_line->>'product_id','')::uuid else null end;
      v_payload_variant := case when v_line ? 'variant_id' then nullif(v_line->>'variant_id','')::uuid else null end;
    exception when others then
      raise exception 'Each line requires a valid id, unit price and discount' using errcode = '22023';
    end;

    select * into v_line_row
    from public.document_lines
    where id = v_line_id and document_id = p_invoice_id
    for update;
    if not found then
      raise exception 'An invoice line does not belong to this invoice' using errcode = '23514';
    end if;
    v_qty := v_line_row.quantity;
    v_conv := coalesce(v_line_row.conversion_to_base, 1);
    if (v_line ? 'product_id' and v_payload_product is distinct from v_line_row.product_id)
       or (v_line ? 'variant_id' and v_payload_variant is distinct from v_line_row.variant_id)
       or (v_line ? 'unit_code' and nullif(v_line->>'unit_code','') is distinct from v_line_row.unit_code) then
      raise exception 'Product, variant and unit cannot be changed on a posted sales invoice; correct them with a return and a new invoice' using errcode = '23514';
    end if;
    begin
      v_new_qty := case when v_line ? 'quantity' then (v_line->>'quantity')::numeric else v_qty end;
    exception when others then
      raise exception 'Each line requires a valid quantity' using errcode = '22023';
    end;
    if v_new_qty is null or v_new_qty <= 0 then
      raise exception 'Quantity must remain positive; lines cannot be added or removed from a posted invoice' using errcode = '22023';
    end if;
    if v_price is null or v_discount is null or v_price < 0 or v_discount < 0
       or v_discount > v_new_qty * v_price then
      raise exception 'Unit price or discount is invalid for invoice line %', v_line_id using errcode = '22023';
    end if;

    v_delta := v_new_qty - v_qty;
    if v_delta <> 0 then
      if v_meta.sales_order_id is not null or exists (
        select 1 from public.sales_invoice_allocations a
        where a.invoice_line_id = v_line_id and a.delivery_line_id is not null
      ) then
        raise exception 'Quantities can only be changed on direct invoices without delivery allocations; correct the delivery or source order instead' using errcode = '23514';
      end if;
      if v_meta.warehouse_id is null then
        raise exception 'Direct sales invoice warehouse is missing; quantity edit is not supported' using errcode = '23514';
      end if;
      if v_conv <= 0 then
        raise exception 'Invoice line unit conversion is invalid' using errcode = '23514';
      end if;
      select count(*) into v_alloc_count
      from public.sales_invoice_allocations
      where invoice_line_id = v_line_id;
      if v_alloc_count <> 1 then
        raise exception 'Direct invoice line allocation is not unique; quantity edit is not supported' using errcode = '23514';
      end if;
      select * into v_alloc
      from public.sales_invoice_allocations
      where invoice_line_id = v_line_id
      for update;
      select product_kind into v_product_kind
      from public.products where id = v_line_row.product_id;
      v_inv_code := case v_product_kind
        when 'finished_good' then '1320'
        when 'purchased_good' then '1330'
        else '1300' end;
      if v_delta > 0 then
        v_lock_key := v_meta.warehouse_id::text || ':' || v_line_row.product_id::text || ':' || coalesce(v_line_row.variant_id::text, '');
        perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
        v_delta_base := v_delta * v_conv;
        select coalesce(sum(sm.quantity_in - sm.quantity_out), 0) into v_available
        from public.stock_movements sm
        where sm.warehouse_id = v_meta.warehouse_id and sm.product_id = v_line_row.product_id
          and sm.variant_id is not distinct from v_line_row.variant_id;
        if v_available < v_delta_base then
          raise exception 'Insufficient stock for product %: available %, requested %',
            v_line_row.product_id, v_available, v_delta_base using errcode = '23514';
        end if;
        v_fifo_cost := private.fifo_unit_cost(v_meta.warehouse_id, v_line_row.product_id, v_line_row.variant_id, v_delta_base);
        v_delta_cost := round(v_delta_base * v_fifo_cost, 2);
        update public.sales_invoice_allocations
           set quantity = v_alloc.quantity + v_delta,
               unit_cost = round(((v_alloc.quantity * v_conv * coalesce(v_alloc.unit_cost, 0))
                 + v_delta_base * v_fifo_cost) / ((v_alloc.quantity + v_delta) * v_conv), 6)
         where id = v_alloc.id;
        v_movements := v_movements || jsonb_build_array(jsonb_build_object(
          'kind', 'out', 'qty_base', v_delta_base, 'qty_entered', v_delta,
          'unit_cost', v_fifo_cost, 'product_id', v_line_row.product_id,
          'variant_id', v_line_row.variant_id, 'unit_code', v_line_row.unit_code,
          'conversion', v_conv
        ));
      else
        v_delta_base := abs(v_delta) * v_conv;
        v_fifo_cost := coalesce(v_alloc.unit_cost, 0);
        v_delta_cost := -round(v_delta_base * v_fifo_cost, 2);
        update public.sales_invoice_allocations
           set quantity = v_alloc.quantity + v_delta
         where id = v_alloc.id;
        v_movements := v_movements || jsonb_build_array(jsonb_build_object(
          'kind', 'in', 'qty_base', v_delta_base, 'qty_entered', abs(v_delta),
          'unit_cost', v_fifo_cost, 'product_id', v_line_row.product_id,
          'variant_id', v_line_row.variant_id, 'unit_code', v_line_row.unit_code,
          'conversion', v_conv
        ));
      end if;
      v_kind_delta := jsonb_set(v_kind_delta, array[v_inv_code],
        to_jsonb(coalesce((v_kind_delta->>v_inv_code)::numeric, 0) + v_delta_cost));
      v_cogs_delta := v_cogs_delta + v_delta_cost;
    end if;

    update public.document_lines
       set quantity = v_new_qty,
           unit_price = v_price,
           discount_amount = v_discount,
           line_total = round(v_new_qty * v_price - v_discount, 2)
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

  -- The receivable is the lines total net of the header discount,
  -- exactly as at posting (editable via p_header_discount; null keeps
  -- the posted value).
  v_header_discount := round(case when p_header_discount is null
    then coalesce(v_invoice.header_discount_amount, 0) else p_header_discount end, 2);
  if v_header_discount < 0 or v_header_discount >= v_new_total then
    raise exception 'Sales invoice header discount is invalid against the revised total' using errcode = '23514';
  end if;
  v_net_total := v_new_total - v_header_discount;
  if v_allocated > v_net_total + 0.005 then
    raise exception 'Posted or reserved customer receipts exceed the revised invoice total' using errcode = '23514';
  end if;

  v_base_total := round(v_net_total * v_invoice.exchange_rate, 2);
  if coalesce(v_invoice.tax_amount, 0) <> 0 or exists (
       select 1 from public.journal_lines
       where journal_id = v_journal.id and account_code in ('2200','1210')
         and (debit > 0 or credit > 0)) then
    raise exception 'Tax-bearing posted invoices cannot be edited; issue a return and a new invoice'
      using errcode = '23514';
  end if;
  v_has_discount_line := exists (
    select 1 from public.journal_lines
    where journal_id = v_journal.id and account_code in ('4110','6120') and debit > 0);
  if v_has_discount_line then
    select round(coalesce(sum(quantity * unit_price), 0) * v_invoice.exchange_rate, 2)
      into v_gross_base
    from public.document_lines
    where document_id = p_invoice_id;
    -- gross - net is the exact discount total (line + header); using the
    -- residual keeps the replacement journal balanced to the cent.
    v_discounts_base := v_gross_base - v_base_total;
    if v_discounts_base < 0 then
      raise exception 'Revised invoice discount exceeds the gross line value' using errcode = '23514';
    end if;
  end if;
  if v_party.party_kind in ('customer','both') and coalesce(v_party.credit_limit,0) > 0 then
    v_credit_exposure := private.sales_party_credit_exposure(
      v_invoice.organization_id, v_invoice.party_id, p_invoice_id);
    v_invoice_exposure := greatest(v_net_total - coalesce(v_posted_allocated,0), 0) * v_invoice.exchange_rate;
    if v_credit_exposure + v_invoice_exposure > v_party.credit_limit + 0.005 then
      raise exception 'Credit limit exceeded. Existing exposure: %, revised outstanding: %, credit limit: %',
        v_credit_exposure, v_invoice_exposure, v_party.credit_limit using errcode = '23514';
    end if;
  end if;

  if v_cogs_delta <> 0 then
    if not exists (select 1 from public.journal_lines
      where journal_id = v_journal.id and account_code = '5100' and debit > 0) then
      raise exception 'The original journal has no cost of goods line; quantity edit is not supported for this invoice' using errcode = '23514';
    end if;
    for v_kind_entry in select value from jsonb_each(v_kind_delta)
    loop
      if coalesce((v_kind_entry->>'value')::numeric, 0) <> 0 and not exists (
        select 1 from public.journal_lines
        where journal_id = v_journal.id and account_code = v_kind_entry->>'key' and credit > 0
      ) then
        raise exception 'The original journal has no inventory line for account %; quantity edit is not supported for this invoice', v_kind_entry->>'key' using errcode = '23514';
      end if;
    end loop;
  end if;

  -- Build the replacement journal from the original lines, changing AR and
  -- revenue. COGS (5100) and inventory lines are copied, absorbing only the
  -- compensating cost delta (zero for price-only edits, so reversal +
  -- replacement still nets to zero on those accounts then).
  select jsonb_agg(
    jsonb_build_object(
      'account_id', jl.account_id,
      'debit', case
        when jl.account_code = '1200' then v_base_total
        when jl.account_code in ('4110','6120') then v_discounts_base
        when jl.account_code = '5100' then jl.debit + v_cogs_delta
        else jl.debit end,
      'credit', case
        when jl.account_code = '4100' then case when v_has_discount_line then v_gross_base else v_base_total end
        when jl.account_code = '1300' then jl.credit + coalesce((v_kind_delta->>'1300')::numeric, 0)
        when jl.account_code = '1320' then jl.credit + coalesce((v_kind_delta->>'1320')::numeric, 0)
        when jl.account_code = '1330' then jl.credit + coalesce((v_kind_delta->>'1330')::numeric, 0)
        else jl.credit end,
      'description', case
        when jl.account_code = '1200' then 'Accounts receivable (adjusted)'
        when jl.account_code = '4100' then 'Sales revenue (adjusted)'
        when jl.account_code in ('4110','6120') then 'Sales discounts given (adjusted)'
        else coalesce(jl.description, 'Adjusted sales invoice')
      end,
      'currency_code', jl.currency_code,
      'exchange_rate', jl.exchange_rate,
      'cost_center_id', jl.cost_center_id::text
    ) order by jl.id
  ) into v_adjusted_lines
  from public.journal_lines jl
  where jl.journal_id = v_journal.id
    and (jl.debit > 0 or jl.credit > 0);
  if coalesce(jsonb_array_length(v_adjusted_lines), 0) < 2 then
    raise exception 'The original journal has no adjustable lines' using errcode = '23514';
  end if;

  -- Invoice-specific reversal. The generic reverse_journal RPC is intentionally
  -- blocked for invoice journals; this duplicates its line-swapping logic but is
  -- safe here because only prices/discounts change and no stock is reversed.
  v_reversal_number := 'REV-' || to_char(v_reversal_date, 'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.journals(
    organization_id, branch_id, journal_number, journal_date, description,
    status, created_by, reversal_of
  ) values (
    v_journal.organization_id, v_journal.branch_id, v_reversal_number, v_reversal_date,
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

  v_adjusted_number := 'SI-JV-' || v_invoice.document_number || '-ADJ-'
    || to_char(v_reversal_date, 'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  v_adjusted_id := private.create_journal_draft_impl(
    v_invoice.organization_id, v_invoice.branch_id, v_adjusted_number, v_reversal_date,
    'Adjusted sales invoice ' || v_invoice.document_number || ' — ' || trim(p_reason),
    v_adjusted_lines
  );
  perform private.post_journal_impl(v_adjusted_id);

  update public.sales_invoices
     set journal_id = v_adjusted_id
   where document_id = p_invoice_id;
  update public.stock_movements
     set journal_id = v_adjusted_id
   where source_document_id = p_invoice_id
     and movement_type = 'sales_invoice'
     and journal_id = v_journal.id;

  update public.documents
     set document_date = coalesce(p_document_date, document_date),
         due_date = coalesce(p_due_date, due_date),
         notes = case when p_notes is null then notes else nullif(trim(p_notes), '') end,
         header_discount_amount = v_header_discount
   where id = p_invoice_id;
  if p_document_date is not null and p_document_date is distinct from v_invoice.document_date then
    update public.stock_movements
       set movement_date = p_document_date::timestamptz
     where source_document_id = p_invoice_id
       and movement_type = 'sales_invoice'
       and journal_id = v_journal.id;
  end if;

  -- Compensating movements for quantity changes, dated today (never
  -- backdated into the FIFO layer order). Inserts fire the FIFO trigger:
  -- outbound relieves the oldest layers, inbound creates a fresh layer.
  for v_line in select value from jsonb_array_elements(v_movements)
  loop
    insert into public.stock_movements(
      organization_id, branch_id, warehouse_id, product_id, variant_id, movement_date,
      movement_type, quantity_in, quantity_out, unit_cost, source_document_id, created_by,
      entered_quantity, unit_code, conversion_to_base, journal_id
    ) values (
      v_invoice.organization_id, v_invoice.branch_id, v_meta.warehouse_id,
      (v_line->>'product_id')::uuid, nullif(v_line->>'variant_id','')::uuid,
      current_date::timestamptz, 'sales_invoice',
      case when v_line->>'kind' = 'in' then (v_line->>'qty_base')::numeric else 0 end,
      case when v_line->>'kind' = 'out' then (v_line->>'qty_base')::numeric else 0 end,
      (v_line->>'unit_cost')::numeric, p_invoice_id, v_actor,
      (v_line->>'qty_entered')::numeric, v_line->>'unit_code',
      (v_line->>'conversion')::numeric, v_adjusted_id
    );
  end loop;

  insert into public.audit_log(
    organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    v_invoice.organization_id, v_invoice.branch_id, v_actor,
    'journal.reversed', 'journals', v_journal.id,
    jsonb_build_object('journal_number', v_journal.journal_number, 'status', 'posted'),
    jsonb_build_object('reversal_journal_id', v_reversal_id,
      'reversal_date', v_reversal_date, 'reason', trim(p_reason))
  );
  insert into public.audit_log(
    organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    v_invoice.organization_id, v_invoice.branch_id, v_actor,
    'sales_invoice.edited_with_reversal', 'documents', p_invoice_id,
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
      'reversal_date', v_reversal_date,
      'journal_reversal_created', true
    )
  );
end;
$function$;

-- The public wrapper keeps the existing 3-argument contract (new
-- parameters default to null) so no caller breaks.
create or replace function public.edit_posted_sales_invoice(
  p_invoice_id uuid,
  p_lines jsonb,
  p_reason text,
  p_header_discount numeric default null,
  p_document_date date default null,
  p_due_date date default null,
  p_notes text default null
) returns void
language sql
security invoker
set search_path = ''
as $function$
  select private.edit_posted_sales_invoice_impl($1, $2, $3, $4, $5, $6, $7);
$function$;

revoke all on function private.edit_posted_sales_invoice_impl(uuid, jsonb, text, numeric, date, date, text) from public, anon;
grant execute on function private.edit_posted_sales_invoice_impl(uuid, jsonb, text, numeric, date, date, text) to authenticated, service_role;
revoke all on function public.edit_posted_sales_invoice(uuid, jsonb, text, numeric, date, date, text) from public, anon;
grant execute on function public.edit_posted_sales_invoice(uuid, jsonb, text, numeric, date, date, text) to authenticated, service_role;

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

  -- The rebuild below posts inventory + payable only; it cannot represent
  -- input VAT or capitalised freight, so refuse those edits instead of
  -- silently dropping the 1210/2240 lines during the reversal.
  if coalesce(v_invoice.tax_amount, 0) <> 0 or exists (
       select 1 from public.journal_lines
       where journal_id = v_journal.id and account_code in ('1210','2200')
         and (debit > 0 or credit > 0)) then
    raise exception 'Tax-bearing supplier invoices cannot be edited; issue a debit note instead'
      using errcode = '23514';
  end if;
  if exists (
       select 1 from public.journal_lines
       where journal_id = v_journal.id and account_code in ('2240','6200')
         and (debit > 0 or credit > 0)) then
    raise exception 'Supplier invoices with freight capitalization cannot be edited; issue a debit note instead'
      using errcode = '23514';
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
