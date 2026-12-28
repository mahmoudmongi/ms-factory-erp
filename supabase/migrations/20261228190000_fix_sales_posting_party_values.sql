-- Follow-up to 20261228180000 (already applied on Test, not yet on Production).
-- The AR insert there listed 11 columns (party_id added) while the revenue and
-- sales-discount rows in the same VALUES list still had 10 values, so posting a
-- sales invoice failed with "VALUES lists must all be the same length"
-- (caught by tests ACC-C01 sales VAT and ACC-H06 FIFO). This migration replaces
-- private.post_sales_invoice_impl with the corrected multi-row insert.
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
  v_lines_total numeric;
  v_gross_doc numeric;
  v_line_discounts_doc numeric;
  v_header_discount numeric;
  v_gross_base numeric;
  v_discounts_base numeric;
  v_base_total numeric;
  v_cogs numeric := 0;
  v_period_count integer;
  v_journal_id uuid;
  v_number text;
  v_base_currency text;
  v_ar public.chart_of_accounts%rowtype;
  v_revenue public.chart_of_accounts%rowtype;
  v_discounts_account public.chart_of_accounts%rowtype;
  v_cogs_account public.chart_of_accounts%rowtype;
  v_inv_account public.chart_of_accounts%rowtype;
  v_row record;
  v_available numeric;
  v_cost numeric;
  v_lock_key text;
  -- Tax (dormant unless organizations.tax_enabled)
  v_org public.organizations%rowtype;
  v_tax_enabled boolean := false;
  v_tax_inclusive boolean := false;
  v_tax_doc numeric := 0;
  v_tax_base numeric := 0;
  v_receivable_base numeric;
  v_revenue_credit numeric;
  v_ar_debit numeric;
  v_tax_account public.chart_of_accounts%rowtype;
  v_tax_row record;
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
      v_cost:=private.fifo_unit_cost(v_meta.warehouse_id,v_row.product_id,v_row.variant_id,v_row.quantity*v_row.conversion_to_base);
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

  select coalesce(sum(line_total),0), coalesce(sum(quantity*unit_price),0), coalesce(sum(discount_amount),0)
  into v_lines_total, v_gross_doc, v_line_discounts_doc
  from public.document_lines where document_id=p_invoice_id;
  v_header_discount := round(coalesce(v_invoice.header_discount_amount,0),2);
  if v_header_discount < 0 or v_header_discount >= v_lines_total then
    raise exception 'Sales invoice header discount is invalid' using errcode='23514';
  end if;
  v_total := v_lines_total - v_header_discount;
  if v_total<=0 then raise exception 'Invoice total must be positive' using errcode='23514'; end if;
  v_base_total:=round(v_total*v_invoice.exchange_rate,2);

  -- Tax: compute per effective-rate group over taxable lines, allocating the
  -- header discount pro-rata by gross line share. Dormant -> all zeroes.
  select * into v_org from public.organizations where id=v_invoice.organization_id;
  v_tax_enabled:=coalesce(v_org.tax_enabled,false);
  v_tax_inclusive:=coalesce(v_org.tax_prices_inclusive,false);
  if v_tax_enabled then
    for v_tax_row in
      select coalesce(p.tax_rate_override, coalesce(v_org.default_tax_rate,0)) as rate,
             coalesce(sum(dl.line_total),0) as gross
      from public.document_lines dl
      join public.products p on p.id=dl.product_id
      where dl.document_id=p_invoice_id and coalesce(p.taxable,true)
      group by 1
    loop
      if v_tax_row.rate>0 and v_lines_total>0 then
        if v_tax_inclusive then
          v_tax_doc:=v_tax_doc+round(
            (v_tax_row.gross - round(v_header_discount*v_tax_row.gross/v_lines_total,2))
            * v_tax_row.rate/(100+v_tax_row.rate),2);
        else
          v_tax_doc:=v_tax_doc+round(
            (v_tax_row.gross - round(v_header_discount*v_tax_row.gross/v_lines_total,2))
            * v_tax_row.rate/100,2);
        end if;
      end if;
    end loop;
    v_tax_doc:=round(v_tax_doc,2);
  end if;
  v_tax_base:=round(v_tax_doc*v_invoice.exchange_rate,2);
  v_receivable_base:=v_base_total
    + case when v_tax_enabled and not v_tax_inclusive then v_tax_base else 0 end;

  if v_party.party_kind in ('customer','both') and coalesce(v_party.credit_limit,0)>0 then
    v_credit_exposure:=private.sales_party_credit_exposure(v_invoice.organization_id,v_invoice.party_id,null);
    if v_credit_exposure+v_receivable_base>v_party.credit_limit+0.005 then
      raise exception 'Credit limit exceeded. Existing exposure: %, new invoice: %, credit limit: %',
        v_credit_exposure,v_receivable_base,v_party.credit_limit using errcode='23514';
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
  select * into v_discounts_account from public.chart_of_accounts where organization_id=v_invoice.organization_id and account_code='6120' and is_active and allow_posting;
  if not found then v_discounts_account := null; end if;
  -- Tax: output VAT payable account is required only when VAT is actually due.
  if v_tax_base>0 then
    select * into v_tax_account from public.chart_of_accounts
    where organization_id=v_invoice.organization_id and account_code='2200' and is_active and allow_posting;
    if not found then raise exception 'Output VAT account 2200 is not configured' using errcode='23514'; end if;
  end if;

  v_number:='SI-JV-'||v_invoice.document_number;
  insert into public.journals(organization_id,branch_id,journal_number,journal_date,description,status,created_by)
  values(v_invoice.organization_id,v_invoice.branch_id,v_number,v_invoice.document_date,
    'Sales invoice '||v_invoice.document_number,'draft',auth.uid())
  returning id into v_journal_id;
  if v_discounts_account.id is not null and (v_line_discounts_doc + v_header_discount) > 0 then
    v_gross_base := round(v_gross_doc * v_invoice.exchange_rate, 2);
    v_discounts_base := round((v_line_discounts_doc + v_header_discount) * v_invoice.exchange_rate, 2);
    v_ar_debit:=v_gross_base - v_discounts_base
      + case when v_tax_enabled and not v_tax_inclusive then v_tax_base else 0 end;
    v_revenue_credit:=v_gross_base
      - case when v_tax_inclusive then v_tax_base else 0 end;
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_ar.account_code,v_ar.id,v_invoice.party_id,'Accounts receivable',v_ar_debit,0,v_base_currency,1),
          (v_journal_id,v_revenue.account_code,v_revenue.id,null,'Sales revenue',0,v_revenue_credit,v_base_currency,1),
          (v_journal_id,v_discounts_account.account_code,v_discounts_account.id,null,'Sales discounts given',v_discounts_base,0,v_base_currency,1);
  else
    v_revenue_credit:=v_base_total
      - case when v_tax_inclusive then v_tax_base else 0 end;
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_ar.account_code,v_ar.id,v_invoice.party_id,'Accounts receivable',v_receivable_base,0,v_base_currency,1),
          (v_journal_id,v_revenue.account_code,v_revenue.id,null,'Sales revenue',0,v_revenue_credit,v_base_currency,1);
  end if;
  if v_tax_base>0 then
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_tax_account.account_code,v_tax_account.id,'Output VAT payable',0,v_tax_base,v_base_currency,1);
  end if;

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
  update public.documents set status='posted', tax_amount=v_tax_doc,
    tax_rate_applied=case when v_total>0 then round(v_tax_doc*100/v_total,4) else coalesce(v_org.default_tax_rate,0) end
    where id=p_invoice_id;
  update public.sales_invoices set journal_id=v_journal_id,posted_at=now() where document_id=p_invoice_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_invoice.organization_id,v_invoice.branch_id,auth.uid(),'sales_invoice.posted','documents',p_invoice_id,
    jsonb_build_object('status','draft'),
    jsonb_build_object('status','posted','journal_id',v_journal_id,'total',v_total,'header_discount',v_header_discount,'line_discounts',v_line_discounts_doc,'direct_invoice',v_meta.sales_order_id is null,'tax_enabled',v_tax_enabled,'tax_amount',v_tax_doc));
end
$function$;;
