-- POSTED INVOICE PARTY / WAREHOUSE EDIT (2026-12-14, user request):
-- the existing full editors (20261213160000 / 20261213161000) keep their
-- signatures and amounts logic; party and warehouse corrections are
-- separate dimension-only RPCs so existing callers never break:
--   * purchase: party change re-attributes the AP journal line and the
--     document; warehouse change moves the inbound movements and their
--     FIFO layers. Both are refused when settlement history or consumed
--     stock would be orphaned (cash allocations, returns, consumed
--     FIFO layers) with an Arabic reason naming the blocker.
--   * sales: party change re-attributes the AR journal line (credit
--     limit of the new customer re-checked). Warehouse change on a
--     direct invoice with stock movements restores the goods to the old
--     warehouse and re-issues them from the new warehouse at its FIFO
--     cost through compensating movements, with reversal + adjusted
--     journal absorbing the COGS difference -- the same mechanics as
--     the quantity editor in 20261213161000. Invoices fed by deliveries
--     or sales orders keep their warehouse (edit the delivery instead).

create or replace function private.edit_posted_purchase_invoice_party_warehouse_impl(
  p_invoice_id uuid, p_party_id uuid, p_warehouse_id uuid, p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.purchase_invoices%rowtype;
  v_journal public.journals%rowtype;
  v_new_party uuid;
  v_new_warehouse uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the posted invoice party or warehouse is required' using errcode = '22023';
  end if;

  select * into v_invoice from public.documents
  where id = p_invoice_id and document_type = 'purchase_invoice' for update;
  if not found then raise exception 'Purchase invoice not found' using errcode = 'P0002'; end if;
  if v_invoice.status <> 'posted' then
    raise exception 'Only posted purchase invoices can be edited' using errcode = '22023';
  end if;
  if not private.has_permission('purchases.post', v_invoice.branch_id)
     or not private.has_permission('accounting.journal.create', v_invoice.branch_id)
     or not private.has_permission('accounting.journal.post', v_invoice.branch_id) then
    raise exception 'Purchase posting and journal create/post permissions are required' using errcode = '42501';
  end if;

  select * into v_meta from public.purchase_invoices where document_id = p_invoice_id for update;
  if not found or v_meta.journal_id is null then
    raise exception 'Posted purchase invoice journal link is missing' using errcode = '23514';
  end if;
  select * into v_journal from public.journals where id = v_meta.journal_id for update;
  if not found or v_journal.status <> 'posted' then
    raise exception 'The original posted journal is missing or is not editable' using errcode = '23514';
  end if;

  v_new_party := coalesce(p_party_id, v_invoice.party_id);
  v_new_warehouse := coalesce(p_warehouse_id, v_meta.warehouse_id);

  if v_new_party is distinct from v_invoice.party_id then
    if not exists (select 1 from public.parties pt
      where pt.id = v_new_party and pt.organization_id = v_invoice.organization_id
        and pt.is_active and pt.party_kind in ('supplier', 'both', 'subcontractor')) then
      raise exception 'لا يمكن التعديل: المورد الجديد غير موجود أو غير مفعّل في هذه المنظمة' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.purchase_returns r
      where r.purchase_invoice_document_id = p_invoice_id and r.status <> 'cancelled') then
      raise exception 'لا يمكن تغيير المورد: على هذه الفاتورة مرتجع مورد قائم؛ ألغِ المرتجع أولاً ثم عدّل المورد' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.cash_document_allocations a
      join public.cash_documents c on c.id = a.cash_document_id
      where a.invoice_document_id = p_invoice_id and c.status <> 'cancelled') then
      raise exception 'لا يمكن تغيير المورد: على هذه الفاتورة سندات دفع مرتبطة بالمورد الحالي؛ ألغِ أو عدّل السندات المرتبطة أولاً ثم عدّل المورد' using errcode = 'P0001';
    end if;
  end if;

  if v_new_warehouse is distinct from v_meta.warehouse_id then
    if v_new_warehouse is null or not exists (select 1 from public.warehouses w
      where w.id = v_new_warehouse and w.branch_id = v_invoice.branch_id and w.is_active) then
      raise exception 'لا يمكن التعديل: المخزن الجديد غير موجود أو غير مفعّل في هذا الفرع' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from public.stock_movements m
      left join public.stock_cost_layers l on l.source_movement_id = m.id
      where m.source_document_id = p_invoice_id and m.movement_type = 'purchase_invoice' and m.quantity_in > 0
      group by m.id, m.quantity_in
      having count(l.id) = 0 or coalesce(sum(l.quantity_remaining), 0) < m.quantity_in - 0.0005
    ) then
      raise exception 'لا يمكن تغيير المخزن: جزء من كمية هذه الفاتورة استُهلك أو بيع من المخزن الحالي؛ أعد الكمية بمرتجع أو صحّح بمستند تعويضي بدلاً من نقل المخزن' using errcode = 'P0001';
    end if;
  end if;
  update public.documents set party_id = v_new_party where id = p_invoice_id;

  if v_new_party is distinct from v_invoice.party_id then
    update public.journal_lines set party_id = v_new_party
    where journal_id = v_journal.id and account_code = '2100';
  end if;

  if v_new_warehouse is distinct from v_meta.warehouse_id then
    update public.purchase_invoices set warehouse_id = v_new_warehouse where document_id = p_invoice_id;
    update public.stock_movements set warehouse_id = v_new_warehouse
    where source_document_id = p_invoice_id and movement_type = 'purchase_invoice';
    update public.stock_cost_layers set warehouse_id = v_new_warehouse
    where source_movement_id in (
      select id from public.stock_movements
      where source_document_id = p_invoice_id and movement_type = 'purchase_invoice');
  end if;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_invoice.organization_id, v_invoice.branch_id, auth.uid(),
    'purchase_invoice.party_warehouse_edited', 'documents', p_invoice_id,
    jsonb_build_object('party_id', v_invoice.party_id, 'warehouse_id', v_meta.warehouse_id),
    jsonb_build_object('party_id', v_new_party, 'warehouse_id', v_new_warehouse, 'reason', trim(p_reason)));
end;
$function$;

create or replace function public.edit_posted_purchase_invoice_party_warehouse(
  p_invoice_id uuid, p_party_id uuid, p_warehouse_id uuid, p_reason text
) returns void
language sql security invoker set search_path = ''
as $function$ select private.edit_posted_purchase_invoice_party_warehouse_impl($1, $2, $3, $4); $function$;
create or replace function private.edit_posted_sales_invoice_party_warehouse_impl(
  p_invoice_id uuid, p_party_id uuid, p_warehouse_id uuid, p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.sales_invoices%rowtype;
  v_journal public.journals%rowtype;
  v_new_party uuid;
  v_new_party_row public.parties%rowtype;
  v_new_warehouse uuid;
  v_reissue boolean := false;
  v_net_total numeric := 0;
  v_posted_allocated numeric := 0;
  v_credit_exposure numeric;
  v_invoice_exposure numeric;
  v_period_count integer;
  v_alloc public.sales_invoice_allocations%rowtype;
  v_line public.document_lines%rowtype;
  v_product_kind text;
  v_inv_code text;
  v_qty_base numeric;
  v_old_cost numeric;
  v_new_cost numeric;
  v_delta_cost numeric;
  v_cogs_delta numeric := 0;
  v_kind_delta jsonb := '{}'::jsonb;
  v_kind_entry jsonb;
  v_move record;
  v_movements jsonb := '[]'::jsonb;
  v_lock_key text;
  v_available numeric;
  v_adjusted_lines jsonb;
  v_reversal_id uuid;
  v_reversal_number text;
  v_adjusted_id uuid;
  v_adjusted_number text;
  v_reversal_date date := current_date;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the posted invoice party or warehouse is required' using errcode = '22023';
  end if;

  select * into v_invoice from public.documents
  where id = p_invoice_id and document_type = 'sales_invoice' for update;
  if not found then raise exception 'Sales invoice not found' using errcode = 'P0002'; end if;
  if v_invoice.status <> 'posted' then
    raise exception 'Only posted sales invoices can use this edit operation' using errcode = '22023';
  end if;
  if not private.has_permission('sales.post', v_invoice.branch_id)
     or not private.has_permission('accounting.journal.create', v_invoice.branch_id)
     or not private.has_permission('accounting.journal.post', v_invoice.branch_id) then
    raise exception 'Sales posting and journal create/post permissions are required' using errcode = '42501';
  end if;

  select * into v_meta from public.sales_invoices where document_id = p_invoice_id for update;
  if not found or v_meta.journal_id is null then
    raise exception 'Posted invoice journal link is missing' using errcode = '23514';
  end if;
  select * into v_journal from public.journals where id = v_meta.journal_id for update;
  if not found or v_journal.status <> 'posted' or v_journal.reversal_of is not null then
    raise exception 'The original posted journal is missing or is not editable' using errcode = '23514';
  end if;
  if exists (select 1 from public.journals where reversal_of = v_journal.id) then
    raise exception 'A reversed journal cannot be edited' using errcode = '23514';
  end if;

  v_new_party := coalesce(p_party_id, v_invoice.party_id);
  v_new_warehouse := coalesce(p_warehouse_id, v_meta.warehouse_id);
  if v_new_party is distinct from v_invoice.party_id then
    select * into v_new_party_row from public.parties
    where id = v_new_party and organization_id = v_invoice.organization_id
      and is_active and party_kind in ('customer', 'both');
    if not found then
      raise exception 'لا يمكن التعديل: العميل الجديد غير موجود أو غير مفعّل في هذه المنظمة' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.sales_returns r
      where r.sales_invoice_document_id = p_invoice_id and r.status <> 'cancelled') then
      raise exception 'لا يمكن تغيير العميل: على هذه الفاتورة مرتجع عميل قائم؛ ألغِ المرتجع أولاً ثم عدّل العميل' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.cash_document_allocations a
      join public.cash_documents c on c.id = a.cash_document_id
      where a.invoice_document_id = p_invoice_id and c.status <> 'cancelled') then
      raise exception 'لا يمكن تغيير العميل: على هذه الفاتورة سندات قبض مرتبطة بالعميل الحالي؛ ألغِ أو عدّل السندات المرتبطة أولاً ثم عدّل العميل' using errcode = 'P0001';
    end if;
    select coalesce(sum(line_total), 0) - coalesce(v_invoice.header_discount_amount, 0) into v_net_total
    from public.document_lines where document_id = p_invoice_id;
    select coalesce(sum(a.allocated_amount), 0) into v_posted_allocated
    from public.cash_document_allocations a
    join public.cash_documents c on c.id = a.cash_document_id
    where a.invoice_document_id = p_invoice_id and c.status = 'posted' and c.document_type = 'receipt';
    if v_new_party_row.party_kind in ('customer', 'both') and coalesce(v_new_party_row.credit_limit, 0) > 0 then
      v_credit_exposure := private.sales_party_credit_exposure(v_invoice.organization_id, v_new_party, p_invoice_id);
      v_invoice_exposure := greatest(v_net_total - coalesce(v_posted_allocated, 0), 0) * v_invoice.exchange_rate;
      if v_credit_exposure + v_invoice_exposure > v_new_party_row.credit_limit + 0.005 then
        raise exception 'لا يمكن التعديل: حد ائتمان العميل الجديد %، وتعريضه الحالي %، والمستحق على الفاتورة %',
          v_new_party_row.credit_limit, v_credit_exposure, v_invoice_exposure using errcode = 'P0001';
      end if;
    end if;
  end if;

  if v_new_warehouse is distinct from v_meta.warehouse_id then
    if v_new_warehouse is null or not exists (select 1 from public.warehouses w
      where w.id = v_new_warehouse and w.branch_id = v_invoice.branch_id and w.is_active) then
      raise exception 'لا يمكن التعديل: المخزن الجديد غير موجود أو غير مفعّل في هذا الفرع' using errcode = 'P0001';
    end if;
    if v_meta.sales_order_id is not null or exists (
      select 1 from public.sales_invoice_allocations a
      where a.delivery_line_id is not null
        and a.invoice_line_id in (select id from public.document_lines where document_id = p_invoice_id)) then
      raise exception 'لا يمكن تغيير المخزن: مخزن هذه الفاتورة يأتي من تسليم أو أمر بيع مرتبط؛ عدّل مستند التسليم أو أمر البيع المصدر' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.stock_movements m
      where m.source_document_id = p_invoice_id and m.movement_type = 'sales_invoice'
        and (m.quantity_in > 0 or m.quantity_out > 0)) then
      if v_meta.warehouse_id is null then
        raise exception 'لا يمكن تغيير المخزن: مخزن الفاتورة الحالي غير مسجل رغم وجود حركات مخزون مرتبطة بها' using errcode = 'P0001';
      end if;
      v_reissue := true;
    end if;
  end if;

  if not v_reissue then
    update public.documents set party_id = v_new_party where id = p_invoice_id;
    if v_new_party is distinct from v_invoice.party_id then
      update public.journal_lines set party_id = v_new_party
      where journal_id = v_journal.id and account_code = '1200';
    end if;
    if v_new_warehouse is distinct from v_meta.warehouse_id then
      update public.sales_invoices set warehouse_id = v_new_warehouse where document_id = p_invoice_id;
    end if;
    insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
    values (v_invoice.organization_id, v_invoice.branch_id, auth.uid(),
      'sales_invoice.party_warehouse_edited', 'documents', p_invoice_id,
      jsonb_build_object('party_id', v_invoice.party_id, 'warehouse_id', v_meta.warehouse_id),
      jsonb_build_object('party_id', v_new_party, 'warehouse_id', v_new_warehouse, 'reason', trim(p_reason)));
    return;
  end if;
  perform fp.id from public.financial_periods fp
  where fp.organization_id = v_invoice.organization_id
    and v_reversal_date between fp.start_date and fp.end_date for share;
  select count(*) into v_period_count
  from public.financial_periods fp
  where fp.organization_id = v_invoice.organization_id
    and v_reversal_date between fp.start_date and fp.end_date and fp.status = 'open';
  if v_period_count <> 1 then
    raise exception 'The edit date must belong to exactly one open financial period' using errcode = '23514';
  end if;

  for v_alloc in
    select a.* from public.sales_invoice_allocations a
    where a.invoice_line_id in (select id from public.document_lines where document_id = p_invoice_id)
    order by a.id
  loop
    select * into v_line from public.document_lines where id = v_alloc.invoice_line_id for update;
    if not found then raise exception 'An invoice line does not belong to this invoice' using errcode = '23514'; end if;
    select product_kind into v_product_kind from public.products where id = v_line.product_id;
    v_inv_code := case v_product_kind
      when 'finished_good' then '1320'
      when 'purchased_good' then '1330'
      else '1300' end;
    v_qty_base := v_alloc.quantity * coalesce(v_line.conversion_to_base, 1);
    v_old_cost := coalesce(v_alloc.unit_cost, 0);
    v_lock_key := v_new_warehouse::text || ':' || v_line.product_id::text || ':' || coalesce(v_line.variant_id::text, '');
    perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
    select coalesce(sum(sm.quantity_in - sm.quantity_out), 0) into v_available
    from public.stock_movements sm
    where sm.warehouse_id = v_new_warehouse and sm.product_id = v_line.product_id
      and sm.variant_id is not distinct from v_line.variant_id;
    if v_available < v_qty_base - 0.000001 then
      raise exception 'لا يمكن التعديل: الكمية المتاحة في المخزن الجديد هي % والكمية المطلوب نقلها %؛ وفّر الكمية في المخزن الجديد أولاً',
        v_available, v_qty_base using errcode = 'P0001';
    end if;
    v_new_cost := private.fifo_unit_cost(v_new_warehouse, v_line.product_id, v_line.variant_id, v_qty_base);
    v_delta_cost := round(v_qty_base * (v_new_cost - v_old_cost), 2);
    update public.sales_invoice_allocations set unit_cost = v_new_cost where id = v_alloc.id;
    v_kind_delta := jsonb_set(v_kind_delta, array[v_inv_code],
      to_jsonb(coalesce((v_kind_delta->>v_inv_code)::numeric, 0) + v_delta_cost));
    v_cogs_delta := v_cogs_delta + v_delta_cost;
    v_movements := v_movements || jsonb_build_array(
      jsonb_build_object('kind', 'in', 'warehouse_id', v_meta.warehouse_id,
        'qty_base', v_qty_base, 'qty_entered', v_alloc.quantity, 'unit_cost', v_old_cost,
        'product_id', v_line.product_id, 'variant_id', v_line.variant_id,
        'unit_code', v_line.unit_code, 'conversion', coalesce(v_line.conversion_to_base, 1)),
      jsonb_build_object('kind', 'out', 'warehouse_id', v_new_warehouse,
        'qty_base', v_qty_base, 'qty_entered', v_alloc.quantity, 'unit_cost', v_new_cost,
        'product_id', v_line.product_id, 'variant_id', v_line.variant_id,
        'unit_code', v_line.unit_code, 'conversion', coalesce(v_line.conversion_to_base, 1)));
  end loop;

  if v_cogs_delta <> 0 then
    if not exists (select 1 from public.journal_lines
      where journal_id = v_journal.id and account_code = '5100' and debit > 0) then
      raise exception 'لا يمكن تغيير المخزن: قيد الفاتورة الأصلي بلا سطر تكلفة بضاعة مباعة؛ عدّل المخزن قبل الترحيل أو بمستند جديد' using errcode = 'P0001';
    end if;
    for v_kind_entry in select value from jsonb_each(v_kind_delta)
    loop
      if coalesce((v_kind_entry->>'value')::numeric, 0) <> 0 and not exists (
        select 1 from public.journal_lines
        where journal_id = v_journal.id and account_code = v_kind_entry->>'key' and credit > 0
      ) then
        raise exception 'لا يمكن تغيير المخزن: قيد الفاتورة الأصلي بلا سطر مخزون للحساب %؛ عدّل المخزن قبل الترحيل أو بمستند جديد',
          v_kind_entry->>'key' using errcode = 'P0001';
      end if;
    end loop;
  end if;
  select jsonb_agg(
    jsonb_build_object(
      'account_id', jl.account_id,
      'debit', case
        when jl.account_code = '5100' then jl.debit + v_cogs_delta
        else jl.debit end,
      'credit', case
        when jl.account_code = '1300' then jl.credit + coalesce((v_kind_delta->>'1300')::numeric, 0)
        when jl.account_code = '1320' then jl.credit + coalesce((v_kind_delta->>'1320')::numeric, 0)
        when jl.account_code = '1330' then jl.credit + coalesce((v_kind_delta->>'1330')::numeric, 0)
        else jl.credit end,
      'description', coalesce(jl.description, 'Adjusted sales invoice'),
      'currency_code', jl.currency_code,
      'exchange_rate', jl.exchange_rate,
      'cost_center_id', jl.cost_center_id::text,
      'party_id', case when jl.account_code = '1200' then v_new_party::text else jl.party_id::text end
    ) order by jl.id
  ) into v_adjusted_lines
  from public.journal_lines jl
  where jl.journal_id = v_journal.id and (jl.debit > 0 or jl.credit > 0);
  if coalesce(jsonb_array_length(v_adjusted_lines), 0) < 2 then
    raise exception 'The original journal has no adjustable lines' using errcode = '23514';
  end if;

  v_reversal_number := 'REV-' || to_char(v_reversal_date, 'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.journals(
    organization_id, branch_id, journal_number, journal_date, description,
    status, created_by, reversal_of
  ) values (
    v_journal.organization_id, v_journal.branch_id, v_reversal_number, v_reversal_date,
    'Reversal of ' || v_journal.journal_number || ' — ' || trim(p_reason),
    'draft', auth.uid(), v_journal.id
  ) returning id into v_reversal_id;

  insert into public.journal_lines(
    journal_id, account_code, account_id, cost_center_id, party_id, description,
    debit, credit, currency_code, exchange_rate
  )
  select v_reversal_id, ca.account_code, jl.account_id, jl.cost_center_id, jl.party_id,
         'Reversal: ' || coalesce(jl.description, v_journal.description, v_journal.journal_number),
         jl.credit, jl.debit, jl.currency_code, jl.exchange_rate
  from public.journal_lines jl
  join public.chart_of_accounts ca on ca.id = jl.account_id
  where jl.journal_id = v_journal.id and ca.organization_id = v_journal.organization_id;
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
    v_adjusted_lines);
  perform private.post_journal_impl(v_adjusted_id);

  update public.sales_invoices
     set journal_id = v_adjusted_id, warehouse_id = v_new_warehouse
   where document_id = p_invoice_id;
  update public.documents set party_id = v_new_party where id = p_invoice_id;
  update public.stock_movements
     set journal_id = v_adjusted_id
   where source_document_id = p_invoice_id
     and movement_type = 'sales_invoice'
     and journal_id = v_journal.id;

  for v_move in select value from jsonb_array_elements(v_movements)
  loop
    insert into public.stock_movements(
      organization_id, branch_id, warehouse_id, product_id, variant_id, movement_date,
      movement_type, quantity_in, quantity_out, unit_cost, source_document_id, created_by,
      entered_quantity, unit_code, conversion_to_base, journal_id
    ) values (
      v_invoice.organization_id, v_invoice.branch_id, (v_move.value->>'warehouse_id')::uuid,
      (v_move.value->>'product_id')::uuid, nullif(v_move.value->>'variant_id', '')::uuid,
      current_date::timestamptz, 'sales_invoice',
      case when v_move.value->>'kind' = 'in' then (v_move.value->>'qty_base')::numeric else 0 end,
      case when v_move.value->>'kind' = 'out' then (v_move.value->>'qty_base')::numeric else 0 end,
      (v_move.value->>'unit_cost')::numeric, p_invoice_id, auth.uid(),
      (v_move.value->>'qty_entered')::numeric, v_move.value->>'unit_code',
      (v_move.value->>'conversion')::numeric, v_adjusted_id
    );
  end loop;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_invoice.organization_id, v_invoice.branch_id, auth.uid(),
    'journal.reversed', 'journals', v_journal.id,
    jsonb_build_object('journal_number', v_journal.journal_number, 'status', 'posted'),
    jsonb_build_object('reversal_journal_id', v_reversal_id, 'reversal_date', v_reversal_date, 'reason', trim(p_reason)));
  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_invoice.organization_id, v_invoice.branch_id, auth.uid(),
    'sales_invoice.party_warehouse_edited', 'documents', p_invoice_id,
    jsonb_build_object('party_id', v_invoice.party_id, 'warehouse_id', v_meta.warehouse_id, 'journal_id', v_journal.id),
    jsonb_build_object('party_id', v_new_party, 'warehouse_id', v_new_warehouse,
      'journal_id', v_adjusted_id, 'reversal_journal_id', v_reversal_id,
      'cogs_delta', v_cogs_delta, 'reason', trim(p_reason)));
end;
$function$;

create or replace function public.edit_posted_sales_invoice_party_warehouse(
  p_invoice_id uuid, p_party_id uuid, p_warehouse_id uuid, p_reason text
) returns void
language sql security invoker set search_path = ''
as $function$ select private.edit_posted_sales_invoice_party_warehouse_impl($1, $2, $3, $4); $function$;

revoke all on function private.edit_posted_purchase_invoice_party_warehouse_impl(uuid,uuid,uuid,text) from public, anon;
grant execute on function private.edit_posted_purchase_invoice_party_warehouse_impl(uuid,uuid,uuid,text) to authenticated, service_role;
revoke all on function public.edit_posted_purchase_invoice_party_warehouse(uuid,uuid,uuid,text) from public, anon;
grant execute on function public.edit_posted_purchase_invoice_party_warehouse(uuid,uuid,uuid,text) to authenticated, service_role;
revoke all on function private.edit_posted_sales_invoice_party_warehouse_impl(uuid,uuid,uuid,text) from public, anon;
grant execute on function private.edit_posted_sales_invoice_party_warehouse_impl(uuid,uuid,uuid,text) to authenticated, service_role;
revoke all on function public.edit_posted_sales_invoice_party_warehouse(uuid,uuid,uuid,text) from public, anon;
grant execute on function public.edit_posted_sales_invoice_party_warehouse(uuid,uuid,uuid,text) to authenticated, service_role;






