-- FIX (accounting audit ACC-H01): this editor predates header discounts
-- (20261212150000) and ignored documents.header_discount_amount: with the
-- gross-up presentation (4110 line present) the adjusted journal never
-- balanced; with the net presentation it overstated AR/revenue by the
-- header discount. The replacement journal now mirrors the presentation
-- locked in at posting time: 4110 line present -> gross revenue, discounts
-- (line + header) to 4110, AR net; otherwise everything net. Allocation and
-- credit-limit guards also use the net total. Header discount itself stays
-- immutable on posted invoices, as at posting.
--
-- Any-time edits of a posted sales invoice now keep a complete accounting trail:
--   1. the original posted journal is preserved unchanged;
--   2. an invoice-specific reversal journal is posted (reversal_of = original);
--   3. a new adjusted journal is posted with the revised AR / revenue amounts;
--   4. the invoice and its stock movements point at the adjusted journal.
--
-- The generic reverse_journal RPC deliberately rejects invoice journals because a
-- generic reversal would leave stock and settlement effects unchanged. Here only
-- unit price and discount change: quantities, products and stock valuation stay
-- the same, and the COGS/inventory lines are copied unchanged into the adjusted
-- journal so reversal + replacement net to zero on those accounts. Cash
-- allocations are preserved and outstanding is derived from the new journal.
-- Balances are derived from posted journals plus cash allocations, so replacing
-- the journal is what updates the receivable balance.
create or replace function private.edit_posted_sales_invoice_impl(
  p_invoice_id uuid,
  p_lines jsonb,
  p_reason text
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
    if v_price is null or v_discount is null or v_price < 0 or v_discount < 0
       or v_discount > v_qty * v_price then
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

  -- Header discount is immutable after posting but must be honoured here:
  -- the receivable is the lines total net of it, exactly as at posting.
  v_header_discount := round(coalesce(v_invoice.header_discount_amount, 0), 2);
  if v_header_discount < 0 or v_header_discount >= v_new_total then
    raise exception 'Sales invoice header discount is invalid against the revised total' using errcode = '23514';
  end if;
  v_net_total := v_new_total - v_header_discount;
  if v_allocated > v_net_total + 0.005 then
    raise exception 'Posted or reserved customer receipts exceed the revised invoice total' using errcode = '23514';
  end if;

  v_base_total := round(v_net_total * v_invoice.exchange_rate, 2);
  v_has_discount_line := exists (
    select 1 from public.journal_lines
    where journal_id = v_journal.id and account_code = '4110' and debit > 0);
  if v_has_discount_line then
    select round(coalesce(sum(quantity * unit_price), 0) * v_invoice.exchange_rate, 2),
           round((coalesce(sum(discount_amount), 0) + v_header_discount) * v_invoice.exchange_rate, 2)
      into v_gross_base, v_discounts_base
    from public.document_lines
    where document_id = p_invoice_id;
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

  -- Build the replacement journal from the original lines, changing only AR and revenue.
  -- COGS and inventory lines are copied so the reversal + replacement net to zero
  -- on those accounts, leaving stock valuation untouched.
  select jsonb_agg(
    jsonb_build_object(
      'account_id', jl.account_id,
      'debit', case
        when jl.account_code = '1200' then case when v_has_discount_line then v_gross_base - v_discounts_base else v_base_total end
        when jl.account_code = '4110' then v_discounts_base
        else jl.debit end,
      'credit', case
        when jl.account_code = '4100' then case when v_has_discount_line then v_gross_base else v_base_total end
        else jl.credit end,
      'description', case
        when jl.account_code = '1200' then 'Accounts receivable (adjusted)'
        when jl.account_code = '4100' then 'Sales revenue (adjusted)'
        when jl.account_code = '4110' then 'Sales discounts given (adjusted)'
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

-- The public wrapper keeps the existing 3-argument contract so no caller breaks.
create or replace function public.edit_posted_sales_invoice(
  p_invoice_id uuid,
  p_lines jsonb,
  p_reason text
) returns void
language sql
security invoker
set search_path = ''
as $function$
  select private.edit_posted_sales_invoice_impl($1, $2, $3);
$function$;

revoke all on function private.edit_posted_sales_invoice_impl(uuid, jsonb, text) from public, anon;
grant execute on function private.edit_posted_sales_invoice_impl(uuid, jsonb, text) to authenticated, service_role;
revoke all on function public.edit_posted_sales_invoice(uuid, jsonb, text) from public, anon;
grant execute on function public.edit_posted_sales_invoice(uuid, jsonb, text) to authenticated, service_role;
