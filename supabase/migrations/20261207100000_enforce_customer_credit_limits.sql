create or replace function private.sales_party_credit_exposure(
 p_organization_id uuid,p_party_id uuid,p_exclude_document_id uuid default null
) returns numeric
language sql
stable
security definer
set search_path = ''
as $function$
 select coalesce(round(sum(greatest(
   coalesce(lines.invoice_total,0)
   - least(coalesce(payments.paid_amount,0),greatest(coalesce(lines.invoice_total,0)-coalesce(returns.returned_amount,0),0))
   - coalesce(returns.returned_amount,0),
   0
 ) * coalesce(d.exchange_rate,1)),2),0)::numeric
 from public.documents d
 join public.sales_invoices si on si.document_id=d.id and si.journal_id is not null
 left join lateral (
   select coalesce(sum(dl.line_total),0) as invoice_total
   from public.document_lines dl where dl.document_id=d.id
 ) lines on true
 left join lateral (
   select coalesce(sum(a.allocated_amount),0) as paid_amount
   from public.cash_document_allocations a
   join public.cash_documents cd on cd.id=a.cash_document_id
   where a.invoice_document_id=d.id and cd.status='posted' and cd.document_type='receipt'
 ) payments on true
 left join lateral (
   select coalesce(sum(r.total_amount),0) as returned_amount
   from public.sales_returns r where r.sales_invoice_document_id=d.id and r.status='posted'
 ) returns on true
 where d.organization_id=p_organization_id
   and d.party_id=p_party_id
   and d.document_type='sales_invoice'
   and d.status='posted'
   and d.id is distinct from p_exclude_document_id
   and not exists(select 1 from public.journals reversal where reversal.reversal_of=si.journal_id);
$function$;

revoke all on function private.sales_party_credit_exposure(uuid,uuid,uuid) from public,anon,authenticated;
create index if not exists documents_sales_credit_exposure_idx
 on public.documents(organization_id,party_id,document_type,status)
 where document_type='sales_invoice' and status='posted';

CREATE OR REPLACE FUNCTION private.post_sales_invoice_impl(p_invoice_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.sales_invoices%rowtype;
  v_party public.parties%rowtype;
  v_credit_exposure numeric;
  v_order public.documents%rowtype;
  v_total numeric;
  v_base_total numeric;
  v_cogs numeric := 0;
  v_period_count integer;
  v_journal_id uuid;
  v_number text;
  v_base_currency text;
  v_ar public.chart_of_accounts%rowtype;
  v_revenue public.chart_of_accounts%rowtype;
  v_cogs_account public.chart_of_accounts%rowtype;
  v_inv_account public.chart_of_accounts%rowtype;
  v_row record;
  v_available numeric;
  v_cost numeric;
  v_lock_key text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_invoice from public.documents
  where id=p_invoice_id and document_type='sales_invoice' for update;
  if not found then raise exception 'Sales invoice not found' using errcode='P0002'; end if;
  if v_invoice.status<>'draft' then raise exception 'Only draft sales invoices can be posted' using errcode='22023'; end if;
  if not private.has_permission('sales.post',v_invoice.branch_id)
     or not private.has_permission('accounting.journal.post',v_invoice.branch_id) then
    raise exception 'You do not have permission to post sales invoices' using errcode='42501';
  end if;
  select * into v_meta from public.sales_invoices where document_id=p_invoice_id for update;
  if not found then raise exception 'Sales invoice metadata is missing' using errcode='23514'; end if;
  select * into v_party from public.parties
  where id=v_invoice.party_id and organization_id=v_invoice.organization_id
  for update;
  if not found then raise exception 'Sales invoice customer is missing from this organization' using errcode='23514'; end if;

  if v_meta.sales_order_id is null then
    if v_meta.warehouse_id is null or not exists (
      select 1 from public.warehouses w
      where w.id=v_meta.warehouse_id and w.branch_id=v_invoice.branch_id and w.is_active
    ) then raise exception 'Direct sales invoice requires an active warehouse in its branch' using errcode='23514'; end if;
    if not exists (
      select 1 from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=p_invoice_id
    ) then raise exception 'Direct sales invoice has no invoice-line allocations' using errcode='23514'; end if;
    if exists (
      select 1 from public.document_lines il
      left join (
        select a.invoice_line_id,sum(a.quantity) as allocated
        from public.sales_invoice_allocations a group by a.invoice_line_id
      ) a on a.invoice_line_id=il.id
      where il.document_id=p_invoice_id
        and (coalesce(a.allocated,0)<>il.quantity)
    ) then raise exception 'Direct sales invoice allocation does not match invoice quantity' using errcode='23514'; end if;
    if exists (
      select 1 from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=p_invoice_id and a.delivery_line_id is not null
    ) then raise exception 'Direct sales invoice cannot mix delivery and direct allocations' using errcode='23514'; end if;

    for v_row in
      select a.id as allocation_id,a.quantity,il.conversion_to_base,il.unit_code,il.product_id,il.variant_id,p.base_unit
      from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      join public.products p on p.id=il.product_id
      where il.document_id=p_invoice_id
      order by il.product_id,coalesce(il.variant_id,'00000000-0000-0000-0000-000000000000'::uuid),a.id
      for update of a
    loop
      v_lock_key:=v_meta.warehouse_id::text||':'||v_row.product_id::text||':'||coalesce(v_row.variant_id::text,'');
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key,0));
      select coalesce(sum(sm.quantity_in-sm.quantity_out),0) into v_available
      from public.stock_movements sm
      where sm.warehouse_id=v_meta.warehouse_id and sm.product_id=v_row.product_id
        and sm.variant_id is not distinct from v_row.variant_id;
      if v_available < v_row.quantity*v_row.conversion_to_base then
        raise exception 'Insufficient stock for product %: available %, requested %',
          v_row.product_id,v_available,v_row.quantity*v_row.conversion_to_base using errcode='23514';
      end if;
      select case when coalesce(sum(sm.quantity_in-sm.quantity_out),0)>0 then greatest(0,
        sum(sm.quantity_in*sm.unit_cost-sm.quantity_out*sm.unit_cost)
        /sum(sm.quantity_in-sm.quantity_out)) else 0 end into v_cost
      from public.stock_movements sm
      where sm.warehouse_id=v_meta.warehouse_id and sm.product_id=v_row.product_id
        and sm.variant_id is not distinct from v_row.variant_id;
      update public.sales_invoice_allocations set unit_cost=v_cost where id=v_row.allocation_id;
      insert into public.stock_movements(
        organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
        quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base
      ) values (
        v_invoice.organization_id,v_invoice.branch_id,v_meta.warehouse_id,v_row.product_id,v_row.variant_id,
        v_invoice.document_date::timestamptz,'sales_invoice',0,v_row.quantity*v_row.conversion_to_base,v_cost,
        p_invoice_id,auth.uid(),v_row.quantity,v_row.unit_code,v_row.conversion_to_base
      );
    end loop;
    select coalesce(sum(a.quantity*il.conversion_to_base*a.unit_cost),0) into v_cogs
    from public.sales_invoice_allocations a
    join public.document_lines il on il.id=a.invoice_line_id
    where il.document_id=p_invoice_id;
  else
    select * into v_order from public.documents
    where id=v_meta.sales_order_id and document_type='sales_order';
    if not found then raise exception 'Source sales order not found' using errcode='P0002'; end if;
    if not exists (
      select 1 from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=p_invoice_id
    ) then raise exception 'Sales invoice has no delivery allocations' using errcode='23514'; end if;
    if exists (
      select 1 from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      join public.sales_delivery_lines dl on dl.id=a.delivery_line_id
      join public.sales_deliveries sd on sd.id=dl.delivery_id
      where il.document_id=p_invoice_id and (sd.status<>'posted' or sd.sales_order_id<>v_meta.sales_order_id)
    ) then raise exception 'Invoice contains a non-posted or unrelated delivery allocation' using errcode='23514'; end if;
    if exists (
      select 1 from (
        select a.delivery_line_id,sum(a.quantity) as invoiced_quantity
        from public.sales_invoice_allocations a
        join public.document_lines il on il.id=a.invoice_line_id
        join public.documents inv on inv.id=il.document_id
        where inv.status in ('draft','posted')
        group by a.delivery_line_id
      ) totals
      join public.sales_delivery_lines dl on dl.id=totals.delivery_line_id
      where totals.invoiced_quantity>dl.quantity
    ) then raise exception 'Invoiced quantity exceeds delivered quantity' using errcode='23514'; end if;

    select coalesce(sum(a.quantity*c.unit_cost),0) into v_cogs
    from public.sales_invoice_allocations a
    join public.document_lines il on il.id=a.invoice_line_id
    join public.sales_delivery_costs c on c.sales_delivery_line_id=a.delivery_line_id
    where il.document_id=p_invoice_id;
  end if;

  select coalesce(sum(line_total),0) into v_total
  from public.document_lines where document_id=p_invoice_id;
  if v_total<=0 then raise exception 'Invoice total must be positive' using errcode='23514'; end if;
  v_base_total:=round(v_total*v_invoice.exchange_rate,2);
  if v_party.party_kind in ('customer','both') and coalesce(v_party.credit_limit,0)>0 then
    v_credit_exposure:=private.sales_party_credit_exposure(v_invoice.organization_id,v_invoice.party_id,null);
    if v_credit_exposure+v_base_total>v_party.credit_limit+0.005 then
      raise exception 'Credit limit exceeded. Existing exposure: %, new invoice: %, credit limit: %',
        v_credit_exposure,v_base_total,v_party.credit_limit using errcode='23514';
    end if;
  end if;
  perform fp.id from public.financial_periods fp
  where fp.organization_id=v_invoice.organization_id
    and v_invoice.document_date between fp.start_date and fp.end_date for share;
  select count(*) into v_period_count from public.financial_periods fp
  where fp.organization_id=v_invoice.organization_id
    and v_invoice.document_date between fp.start_date and fp.end_date and fp.status='open';
  if v_period_count<>1 then raise exception 'Invoice date must belong to exactly one open financial period' using errcode='23514'; end if;
  select base_currency into v_base_currency from public.organizations where id=v_invoice.organization_id;
  select * into v_ar from public.chart_of_accounts where organization_id=v_invoice.organization_id and account_code='1200' and is_active and allow_posting;
  if not found then raise exception 'Accounts Receivable account 1200 is not configured' using errcode='23514'; end if;
  select * into v_revenue from public.chart_of_accounts where organization_id=v_invoice.organization_id and account_code='4100' and is_active and allow_posting;
  if not found then raise exception 'Sales Revenue account 4100 is not configured' using errcode='23514'; end if;
  select * into v_cogs_account from public.chart_of_accounts where organization_id=v_invoice.organization_id and account_code='5100' and is_active and allow_posting;
  if not found then raise exception 'Cost of Sales account 5100 is not configured' using errcode='23514'; end if;

  v_number:='SI-JV-'||v_invoice.document_number;
  insert into public.journals(organization_id,branch_id,journal_number,journal_date,description,status,created_by)
  values(v_invoice.organization_id,v_invoice.branch_id,v_number,v_invoice.document_date,
    'Sales invoice '||v_invoice.document_number,'draft',auth.uid())
  returning id into v_journal_id;
  insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
  values(v_journal_id,v_ar.account_code,v_ar.id,'Accounts receivable',v_base_total,0,v_base_currency,1),
        (v_journal_id,v_revenue.account_code,v_revenue.id,'Sales revenue',0,v_base_total,v_base_currency,1);

  if v_cogs>0 then
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_cogs_account.account_code,v_cogs_account.id,'Cost of goods sold',v_cogs,0,v_base_currency,1);
    for v_row in
      select case p.product_kind when 'finished_good' then '1320' when 'purchased_good' then '1330' else '1300' end as account_code,
        sum(a.quantity*il.conversion_to_base*coalesce(a.unit_cost,c.unit_cost)) as amount
      from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      left join public.sales_delivery_lines dl on dl.id=a.delivery_line_id
      left join public.document_lines ol on ol.id=dl.sales_order_line_id
      join public.products p on p.id=coalesce(ol.product_id,il.product_id)
      left join public.sales_delivery_costs c on c.sales_delivery_line_id=a.delivery_line_id
      where il.document_id=p_invoice_id group by 1
    loop
      select * into v_inv_account from public.chart_of_accounts
      where organization_id=v_invoice.organization_id and account_code=v_row.account_code and is_active and allow_posting;
      if not found then raise exception 'Inventory account % is not configured',v_row.account_code using errcode='23514'; end if;
      insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
      values(v_journal_id,v_inv_account.account_code,v_inv_account.id,'Inventory issued',0,v_row.amount,v_base_currency,1);
    end loop;
  end if;

  perform private.post_journal_impl(v_journal_id);
  update public.stock_movements set journal_id=v_journal_id
    where source_document_id=p_invoice_id and movement_type='sales_invoice' and journal_id is null;
  update public.documents set status='posted' where id=p_invoice_id;
  update public.sales_invoices set journal_id=v_journal_id,posted_at=now() where document_id=p_invoice_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_invoice.organization_id,v_invoice.branch_id,auth.uid(),'sales_invoice.posted','documents',p_invoice_id,
    jsonb_build_object('status','draft'),
    jsonb_build_object('status','posted','journal_id',v_journal_id,'total',v_total,'direct_invoice',v_meta.sales_order_id is null));
end
$function$;

CREATE OR REPLACE FUNCTION private.edit_posted_sales_invoice_impl(p_invoice_id uuid, p_lines jsonb, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.sales_invoices%rowtype;
  v_party public.parties%rowtype;
  v_credit_exposure numeric;
  v_journal public.journals%rowtype;
  v_old_lines jsonb;
  v_new_lines jsonb;
  v_old_total numeric;
  v_new_total numeric;
  v_base_total numeric;
  v_allocated numeric;
  v_posted_allocated numeric;
  v_invoice_exposure numeric;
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
  select * into v_party from public.parties
  where id=v_invoice.party_id and organization_id=v_invoice.organization_id
  for update;
  if not found then raise exception 'Sales invoice customer is missing from this organization' using errcode='23514'; end if;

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

  select coalesce(sum(a.allocated_amount),0) into v_posted_allocated
  from public.cash_document_allocations a
  join public.cash_documents c on c.id=a.cash_document_id
  where a.invoice_document_id=p_invoice_id and c.status='posted' and c.document_type='receipt';
  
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
  if v_party.party_kind in ('customer','both') and coalesce(v_party.credit_limit,0)>0 then
    v_credit_exposure:=private.sales_party_credit_exposure(v_invoice.organization_id,v_invoice.party_id,p_invoice_id);
    v_invoice_exposure:=greatest(v_new_total-coalesce(v_posted_allocated,0),0)*v_invoice.exchange_rate;
    if v_credit_exposure+v_invoice_exposure>v_party.credit_limit+0.005 then
      raise exception 'Credit limit exceeded. Existing exposure: %, revised outstanding: %, credit limit: %',
        v_credit_exposure,v_invoice_exposure,v_party.credit_limit using errcode='23514';
    end if;
  end if;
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


CREATE OR REPLACE FUNCTION private.reverse_journal_impl(p_journal_id uuid, p_reversal_date date, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_journal public.journals%rowtype; v_reversal_id uuid; v_number text; v_line_count integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING errcode='42501'; END IF;
  SELECT * INTO v_journal FROM public.journals WHERE id=p_journal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Journal not found' USING errcode='P0002'; END IF;
  IF EXISTS(SELECT 1 FROM public.sales_invoices WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.purchase_invoices WHERE journal_id=p_journal_id) THEN
    RAISE EXCEPTION 'Invoice journals cannot use generic journal reversal because stock and settlement effects require an invoice-specific workflow; use a return or credit note' USING errcode='23514';
  END IF;
  IF v_journal.status<>'posted' THEN RAISE EXCEPTION 'Only posted journals can be reversed' USING errcode='22023'; END IF;
  IF v_journal.reversal_of IS NOT NULL THEN RAISE EXCEPTION 'A reversal journal cannot itself be reversed' USING errcode='22023'; END IF;
  IF NOT private.has_permission('accounting.journal.create',v_journal.branch_id) OR NOT private.has_permission('accounting.journal.post',v_journal.branch_id) THEN RAISE EXCEPTION 'Journal create and post permissions are required' USING errcode='42501'; END IF;
  IF EXISTS(SELECT 1 FROM public.journals WHERE reversal_of=p_journal_id) THEN RAISE EXCEPTION 'This journal has already been reversed' USING errcode='23505'; END IF;
  IF p_reversal_date IS NULL OR p_reversal_date<v_journal.journal_date OR nullif(trim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'Reversal date must not precede the original date and a reason is required' USING errcode='22023'; END IF;
  SELECT count(*) INTO v_line_count FROM public.journal_lines WHERE journal_id=p_journal_id;
  IF v_line_count<2 THEN RAISE EXCEPTION 'The original journal has no reversible lines' USING errcode='23514'; END IF;
  v_number := 'REV-' || to_char(p_reversal_date,'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  INSERT INTO public.journals(organization_id,branch_id,journal_number,journal_date,description,status,created_by,reversal_of)
  VALUES(v_journal.organization_id,v_journal.branch_id,v_number,p_reversal_date,'Reversal of '||v_journal.journal_number||' — '||trim(p_reason),'draft',auth.uid(),p_journal_id)
  RETURNING id INTO v_reversal_id;
  INSERT INTO public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
  SELECT v_reversal_id,ca.account_code,jl.account_id,'Reversal: '||coalesce(jl.description,v_journal.description,v_journal.journal_number),
    jl.credit,jl.debit,jl.currency_code,jl.exchange_rate
  FROM public.journal_lines jl JOIN public.chart_of_accounts ca ON ca.id=jl.account_id
  WHERE jl.journal_id=p_journal_id AND ca.organization_id=v_journal.organization_id;
  INSERT INTO public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  VALUES(v_journal.organization_id,v_journal.branch_id,auth.uid(),'journal.reversal.created','journals',v_reversal_id,
    jsonb_build_object('reversal_of',p_journal_id,'reason',trim(p_reason)));
  PERFORM private.post_journal_impl(v_reversal_id);
  INSERT INTO public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  VALUES(v_journal.organization_id,v_journal.branch_id,auth.uid(),'journal.reversed','journals',p_journal_id,
    jsonb_build_object('journal_number',v_journal.journal_number,'status','posted'),
    jsonb_build_object('reversal_journal_id',v_reversal_id,'reversal_date',p_reversal_date,'reason',trim(p_reason)));
  RETURN v_reversal_id;
END;
$function$;

