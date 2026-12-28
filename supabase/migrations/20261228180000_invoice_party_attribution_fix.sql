-- Receipt/invoice notes edit made an unpaid invoice look settled (owner report
-- 2026-12-28, مثال مكتب Hero — sales invoice SA-0002 on Production).
--
-- Cause: private.post_sales_invoice_impl / post_purchase_invoice_impl wrote the
-- AR (1200) / AP (2100) journal line without party_id. When the posted invoice
-- was edited, 20261227203000 put the party on the reversal journal's AR line
-- (coalesce fallback) but the original journal line stayed without party. The
-- original journal is no longer linked after the edit, so:
--   * private.invoice_manual_settlement_pools() ignored the original debit
--     (party is null) and counted the reversal credit with the party as a
--     customer payment -> the invoice was FIFO-settled as "مسددة";
--   * the same one-sided movement removed the receivable from party_balances().
-- The 20261227203000 repair also had an off-by-one substring position, so the
-- original invoice journals (journal_number = 'SI-JV-' || number) were never
-- attributed; only reversals and adjusted journals were.
--
-- This migration:
--   1) repairs existing journal_lines (only null party_id on 1200/2100 lines of
--      invoice journals, their reversals and adjusted journals);
--   2) adds party_id to the AR line in post_sales_invoice_impl and to the AP
--      line in post_purchase_invoice_impl so new invoices are attributed;
--   3) defensively attributes the original journal line inside both posted-edit
--      functions before writing the reversal (legacy rows);
--   4) no amounts, statuses or document dates change.
-- After the repair the original journal and its reversal net to zero in the
-- manual settlement pool, so SA-0002 returns to its true unpaid state.

-- 1) repair missing party attribution on invoice journals and their reversals
with invoice_journals as (
  select j.id as journal_id, d.party_id
  from public.journals j
  join public.documents d
    on d.party_id is not null
   and (
     (d.document_type = 'sales_invoice'
      and (j.journal_number = 'SI-JV-' || d.document_number
           or j.journal_number like 'SI-JV-' || d.document_number || '-ADJ-%'))
     or
     (d.document_type = 'purchase_invoice'
      and (j.journal_number = 'PI-JV-' || d.document_number
           or j.journal_number like 'PI-JV-' || d.document_number || '-ADJ-%'))
   )
), targets as (
  select journal_id, party_id from invoice_journals
  union
  select r.id, ij.party_id
  from public.journals r
  join invoice_journals ij on ij.journal_id = r.reversal_of
)
update public.journal_lines l
   set party_id = t.party_id
  from targets t
 where l.journal_id = t.journal_id
   and l.party_id is null
   and l.account_code in ('1200', '2100');

-- 2) posting functions: put the document party on the AR/AP line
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
          (v_journal_id,v_revenue.account_code,v_revenue.id,'Sales revenue',0,v_revenue_credit,v_base_currency,1),
          (v_journal_id,v_discounts_account.account_code,v_discounts_account.id,'Sales discounts given',v_discounts_base,0,v_base_currency,1);
  else
    v_revenue_credit:=v_base_total
      - case when v_tax_inclusive then v_tax_base else 0 end;
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_ar.account_code,v_ar.id,v_invoice.party_id,'Accounts receivable',v_receivable_base,0,v_base_currency,1),
          (v_journal_id,v_revenue.account_code,v_revenue.id,'Sales revenue',0,v_revenue_credit,v_base_currency,1);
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
$function$;

CREATE OR REPLACE FUNCTION private.post_purchase_invoice_impl(p_invoice_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.purchase_invoices%rowtype;
  v_total numeric;
  v_lines_total numeric;
  v_header_discount numeric;
  v_discount_income numeric;
  v_base_total numeric;
  v_inventory_cost numeric;
  v_period_count integer;
  v_journal_id uuid;
  v_base_currency text;
  v_ap public.chart_of_accounts%rowtype;
  v_inv public.chart_of_accounts%rowtype;
  v_discount_account public.chart_of_accounts%rowtype;
  v_row record;
  v_lock_key text;
  -- Tax / H12 additions
  v_org public.organizations%rowtype;
  v_tax_enabled boolean := false;
  v_tax_inclusive boolean := false;
  v_tax_doc numeric := 0;
  v_tax_base numeric := 0;
  v_tax_account public.chart_of_accounts%rowtype;
  v_tax_row record;
  v_target_inventory numeric;
  v_scaled_inventory numeric := 0;
  v_scaled_amount numeric;
  v_line_id uuid;
  v_first_inventory_line uuid;
  -- Freight capitalization additions
  v_freight numeric;
  v_freight_base numeric := 0;
  v_freight_account public.chart_of_accounts%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_invoice from public.documents
  where id=p_invoice_id and document_type='purchase_invoice' for update;
  if not found then raise exception 'Supplier invoice not found' using errcode='P0002'; end if;
  if v_invoice.status<>'draft' then raise exception 'Only draft supplier invoices can be posted' using errcode='22023'; end if;
  if not private.has_permission('purchases.post',v_invoice.branch_id)
     or not private.has_permission('accounting.journal.post',v_invoice.branch_id) then
    raise exception 'You do not have permission to post supplier invoices' using errcode='42501';
  end if;
  select * into v_meta from public.purchase_invoices where document_id=p_invoice_id for update;
  if not found then raise exception 'Supplier invoice metadata is missing' using errcode='23514'; end if;

  v_freight:=round(coalesce(v_invoice.freight_amount,0),2);
  if v_freight<0 then raise exception 'Purchase invoice freight is invalid' using errcode='23514'; end if;
  if v_freight>0 and v_meta.purchase_order_id is not null then
    raise exception 'Freight capitalization is only supported on direct purchase invoices' using errcode='23514';
  end if;

  if v_meta.purchase_order_id is null then
    if v_meta.warehouse_id is null or not exists (
      select 1 from public.warehouses w
      where w.id=v_meta.warehouse_id and w.branch_id=v_invoice.branch_id and w.is_active
    ) then raise exception 'Direct purchase invoice requires an active receiving warehouse in its branch' using errcode='23514'; end if;
    if not exists (
      select 1 from public.purchase_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=p_invoice_id
    ) then raise exception 'Direct purchase invoice has no accepted inventory lines' using errcode='23514'; end if;
    if exists (
      select 1 from public.purchase_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=p_invoice_id
        and (a.receipt_line_id is not null or a.unit_cost is null or a.unit_code is null
          or a.conversion_to_base is null or a.quantity<>coalesce(il.accepted_quantity,il.quantity))
    ) then raise exception 'Direct purchase invoice allocation is incomplete' using errcode='23514'; end if;
    if exists (
      select 1 from public.document_lines il
      left join (
        select a.invoice_line_id,sum(a.quantity) as allocated
        from public.purchase_invoice_allocations a group by a.invoice_line_id
      ) a on a.invoice_line_id=il.id
      where il.document_id=p_invoice_id and coalesce(il.accepted_quantity,il.quantity)>0
        and coalesce(a.allocated,0)<>coalesce(il.accepted_quantity,il.quantity)
    ) then raise exception 'Accepted purchase quantity is not fully allocated to inventory' using errcode='23514'; end if;

    select coalesce(sum(a.quantity*a.conversion_to_base*a.unit_cost),0) into v_inventory_cost
    from public.purchase_invoice_allocations a
    join public.document_lines il on il.id=a.invoice_line_id
    where il.document_id=p_invoice_id;

    for v_row in
      select a.id as allocation_id,a.quantity,a.conversion_to_base,a.unit_cost,a.unit_code,
        il.product_id,il.variant_id
      from public.purchase_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=p_invoice_id
      order by il.product_id,coalesce(il.variant_id,'00000000-0000-0000-0000-000000000000'::uuid),a.id
      for update of a
    loop
      v_lock_key:=v_meta.warehouse_id::text||':'||v_row.product_id::text||':'||coalesce(v_row.variant_id::text,'');
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key,0));
      insert into public.stock_movements(
        organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
        quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base
      ) values (
        v_invoice.organization_id,v_invoice.branch_id,v_meta.warehouse_id,v_row.product_id,v_row.variant_id,
        v_invoice.document_date::timestamptz,'purchase_invoice',
        v_row.quantity*v_row.conversion_to_base,0,v_row.unit_cost,p_invoice_id,auth.uid(),
        v_row.quantity,v_row.unit_code,v_row.conversion_to_base
      );
    end loop;
  else
    if not exists (
      select 1 from public.purchase_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=p_invoice_id
    ) then raise exception 'Supplier invoice has no receipt allocations' using errcode='23514'; end if;
    if exists (
      select 1 from (
        select a.receipt_line_id,sum(a.quantity) as invoiced_quantity
        from public.purchase_invoice_allocations a
        join public.document_lines il on il.id=a.invoice_line_id
        join public.documents inv on inv.id=il.document_id
        where inv.status in ('draft','posted')
        group by a.receipt_line_id
      ) totals join public.purchase_receipt_lines rl on rl.id=totals.receipt_line_id
      where totals.invoiced_quantity>rl.accepted_quantity
    ) then raise exception 'Invoiced quantity exceeds accepted receipt quantity' using errcode='23514'; end if;
    select coalesce(sum(a.quantity*rl.conversion_to_base*rl.unit_cost),0) into v_inventory_cost
    from public.purchase_invoice_allocations a
    join public.document_lines il on il.id=a.invoice_line_id
    join public.purchase_receipt_lines rl on rl.id=a.receipt_line_id
    where il.document_id=p_invoice_id;
  end if;

  select coalesce(sum(line_total),0) into v_lines_total
  from public.document_lines where document_id=p_invoice_id;
  v_header_discount := round(coalesce(v_invoice.header_discount_amount,0),2);
  if v_header_discount < 0 or v_header_discount > v_lines_total then
    raise exception 'Purchase invoice header discount is invalid' using errcode='23514';
  end if;
  v_total := v_lines_total - v_header_discount;
  if v_total<=0 then raise exception 'Supplier invoice total must be positive' using errcode='23514'; end if;
  v_base_total:=round(v_total*v_invoice.exchange_rate,2);
  v_freight_base:=round(v_freight*v_invoice.exchange_rate,2);
  -- Inventory valuation must equal net invoice value plus capitalized
  -- freight, with an optional gross-before-header-discount valuation delta.
  -- Freight and purchase discount are separate payables/income lines below.
  if abs(v_inventory_cost-(v_base_total+v_freight_base))>0.02
     and abs((v_inventory_cost-v_base_total-v_freight_base)-round(v_header_discount*v_invoice.exchange_rate,2))>0.02 then
    raise exception 'Supplier invoice value differs from accepted inventory cost; resolve price variance before posting' using errcode='23514';
  end if;

  -- Tax: same per-rate-group computation as sales. Dormant -> zeroes.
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

  -- ACC-H12 guard: a service purchase invoice whose base total matches an
  -- outsourced-operation cost already accrued to this contractor (Cr 2100
  -- with party attribution) within +-45 days would double-count the service
  -- in WIP/AP. Pay that accrual with a party payment voucher instead.
  if exists (
      select 1 from public.document_lines dl
      join public.products p on p.id=dl.product_id
      where dl.document_id=p_invoice_id and p.product_kind='service'
    ) and (
      exists (
        select 1 from public.production_cost_entries ce
        join public.journal_lines jl on jl.journal_id=ce.journal_id
        where ce.cost_type='outsourced_operation'
          and jl.party_id=v_invoice.party_id and jl.account_code='2100' and jl.credit>0
          and abs(round(ce.amount*ce.exchange_rate,2)-v_base_total)<=0.02
          and ce.cost_date between v_invoice.document_date-45 and v_invoice.document_date+45
      ) or exists (
        select 1 from public.subcontract_job_costs sc
        join public.journal_lines jl on jl.journal_id=sc.journal_id
        where sc.cost_type='outsourced_operation'
          and jl.party_id=v_invoice.party_id and jl.account_code='2100' and jl.credit>0
          and abs(round(sc.amount*sc.exchange_rate,2)-v_base_total)<=0.02
          and sc.cost_date between v_invoice.document_date-45 and v_invoice.document_date+45
      )
    ) then
    raise exception 'Suspected duplicate: this service cost was already accrued to the contractor from an external operation receipt. Do not also post a purchase invoice for it; settle it with a payment voucher to the contractor' using errcode='23514';
  end if;

  perform fp.id from public.financial_periods fp
  where fp.organization_id=v_invoice.organization_id
    and v_invoice.document_date between fp.start_date and fp.end_date for share;
  select count(*) into v_period_count from public.financial_periods fp
  where fp.organization_id=v_invoice.organization_id
    and v_invoice.document_date between fp.start_date and fp.end_date and fp.status='open';
  if v_period_count<>1 then raise exception 'Invoice date must belong to exactly one open financial period' using errcode='23514'; end if;
  select base_currency into v_base_currency from public.organizations where id=v_invoice.organization_id;
  select * into v_ap from public.chart_of_accounts
  where organization_id=v_invoice.organization_id and account_code='2100' and is_active and allow_posting;
  if not found then raise exception 'Accounts Payable account 2100 is not configured' using errcode='23514'; end if;
  if v_tax_base>0 then
    select * into v_tax_account from public.chart_of_accounts
    where organization_id=v_invoice.organization_id and account_code='1210' and is_active and allow_posting;
    if not found then raise exception 'Input VAT account 1210 is not configured' using errcode='23514'; end if;
  end if;

  insert into public.journals(organization_id,branch_id,journal_number,journal_date,description,status,created_by)
  values(v_invoice.organization_id,v_invoice.branch_id,'PI-JV-'||v_invoice.document_number,
    v_invoice.document_date,'Supplier invoice '||v_invoice.document_number,'draft',auth.uid())
  returning id into v_journal_id;

  -- Inclusive prices: the VAT slice must leave inventory, so inventory debit
  -- lines are scaled from v_inventory_cost down to the ex-VAT target.
  v_target_inventory:=v_inventory_cost;
  if v_tax_inclusive and v_tax_base>0 and v_inventory_cost>0 then
    v_target_inventory:=v_inventory_cost-v_tax_base;
  end if;
  for v_row in
    select case p.product_kind when 'finished_good' then '1320' when 'purchased_good' then '1330' else '1300' end as account_code,
      sum(a.quantity*coalesce(a.conversion_to_base,rl.conversion_to_base)*coalesce(a.unit_cost,rl.unit_cost)) as amount
    from public.purchase_invoice_allocations a
    join public.document_lines il on il.id=a.invoice_line_id
    left join public.purchase_receipt_lines rl on rl.id=a.receipt_line_id
    join public.products p on p.id=coalesce(rl.product_id,il.product_id)
    where il.document_id=p_invoice_id group by 1
  loop
    select * into v_inv from public.chart_of_accounts
    where organization_id=v_invoice.organization_id and account_code=v_row.account_code and is_active and allow_posting;
    if not found then raise exception 'Inventory account % is not configured',v_row.account_code using errcode='23514'; end if;
    if v_tax_inclusive and v_tax_base>0 and v_inventory_cost>0 then
      v_scaled_amount:=round(v_row.amount*v_target_inventory/v_inventory_cost,2);
    else
      v_scaled_amount:=v_row.amount;
    end if;
    v_scaled_inventory:=v_scaled_inventory+v_scaled_amount;
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_inv.account_code,v_inv.id,'Accepted inventory received',v_scaled_amount,0,v_base_currency,1)
    returning id into v_line_id;
    if v_first_inventory_line is null then v_first_inventory_line:=v_line_id; end if;
  end loop;
  if v_first_inventory_line is not null and abs(v_scaled_inventory-v_target_inventory)>0.001 then
    update public.journal_lines
       set debit=debit+(v_target_inventory-v_scaled_inventory)
     where id=v_first_inventory_line;
  end if;

  insert into public.journal_lines(journal_id,account_code,account_id,party_id,description,debit,credit,currency_code,exchange_rate)
  values(v_journal_id,v_ap.account_code,v_ap.id,v_invoice.party_id,'Accounts payable',0,
    v_base_total + case when v_tax_enabled and not v_tax_inclusive then v_tax_base else 0 end,
    v_base_currency,1);
  if v_tax_base>0 then
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_tax_account.account_code,v_tax_account.id,'Input VAT recoverable',v_tax_base,0,v_base_currency,1);
  end if;
  if v_freight_base>0 then
    -- Freight was capitalized into the inventory debit above (allocation
    -- unit costs carry it); credit the exact residual to Freight Payable.
    -- The residual absorbs the 6-decimal spread rounding, so the journal
    -- balances by construction. 2240 is settled later by its own voucher.
    select * into v_freight_account from public.chart_of_accounts
    where organization_id=v_invoice.organization_id and account_code='2240' and is_active and allow_posting;
    if not found then raise exception 'Freight Payable account 2240 is not configured' using errcode='23514'; end if;
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_freight_account.account_code,v_freight_account.id,'Freight capitalized into inventory',0,
      v_freight_base,v_base_currency,1);
  end if;
  v_discount_income := round(v_inventory_cost-v_base_total-v_freight_base,2);
  if v_discount_income > 0.005 then
    select * into v_discount_account from public.chart_of_accounts
    where organization_id=v_invoice.organization_id and account_code='4910' and is_active and allow_posting;
    if not found then raise exception 'Purchase Discounts Received account 4910 is not configured' using errcode='23514'; end if;
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_discount_account.account_code,v_discount_account.id,'Purchase discounts received',0,v_discount_income,v_base_currency,1);
  end if;
  perform private.post_journal_impl(v_journal_id);
  update public.stock_movements set journal_id=v_journal_id
    where source_document_id=p_invoice_id and movement_type='purchase_invoice' and journal_id is null;
  update public.documents set status='posted', tax_amount=v_tax_doc,
    tax_rate_applied=case when v_total>0 then round(v_tax_doc*100/v_total,4) else coalesce(v_org.default_tax_rate,0) end
    where id=p_invoice_id;
  update public.purchase_invoices set journal_id=v_journal_id,posted_at=now() where document_id=p_invoice_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_invoice.organization_id,v_invoice.branch_id,auth.uid(),'purchase_invoice.posted','documents',p_invoice_id,
    jsonb_build_object('status','draft'),
    jsonb_build_object('status','posted','journal_id',v_journal_id,'total',v_total,'header_discount',v_header_discount,'freight_amount',v_freight,'freight_base',v_freight_base,'purchase_discounts_received',v_discount_income,'direct_invoice',v_meta.purchase_order_id is null,'tax_enabled',v_tax_enabled,'tax_amount',v_tax_doc));
end
$function$
;

-- 3) posted invoice edit functions: attribute the original journal line before
--    writing the reversal
CREATE OR REPLACE FUNCTION private.edit_posted_sales_invoice_impl(p_invoice_id uuid, p_lines jsonb, p_reason text, p_header_discount numeric DEFAULT NULL::numeric, p_document_date date DEFAULT NULL::date, p_due_date date DEFAULT NULL::date, p_notes text DEFAULT NULL::text)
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
      'cost_center_id', jl.cost_center_id::text,
      'party_id', case when jl.account_code = '1200' then v_invoice.party_id::text else jl.party_id::text end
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
  -- Legacy invoice journals were posted without the party on the AR/AP line while
  -- the reversal below carries it; attribute the original line first, otherwise
  -- the reversal is counted as a manual customer/supplier payment (2026-12-28).
  update public.journal_lines
     set party_id = v_invoice.party_id
   where journal_id = v_journal.id
     and account_code in ('1200', '2100')
     and party_id is null;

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
    journal_id, account_code, account_id, cost_center_id, party_id, description,
    debit, credit, currency_code, exchange_rate
  )
  select v_reversal_id, ca.account_code, jl.account_id, jl.cost_center_id,
         coalesce(jl.party_id, case when ca.account_code = '1200' then v_invoice.party_id end),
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
$function$
;

CREATE OR REPLACE FUNCTION private.edit_posted_purchase_invoice_impl(p_invoice_id uuid, p_document_date date, p_due_date date, p_notes text, p_lines jsonb, p_reason text, p_header_discount numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  -- Legacy invoice journals were posted without the party on the AR/AP line while
  -- the reversal below carries it; attribute the original line first, otherwise
  -- the reversal is counted as a manual customer/supplier payment (2026-12-28).
  update public.journal_lines
     set party_id = v_invoice.party_id
   where journal_id = v_journal.id
     and account_code in ('1200', '2100')
     and party_id is null;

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
    journal_id, account_code, account_id, cost_center_id, party_id, description,
    debit, credit, currency_code, exchange_rate
  )
  select v_reversal_id, ca.account_code, jl.account_id, jl.cost_center_id,
         coalesce(jl.party_id, case when ca.account_code = '2100' then v_invoice.party_id end),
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
    journal_id, account_code, account_id, party_id, description, debit, credit, currency_code, exchange_rate
  ) values (
    v_adjusted_id, v_ap.account_code, v_ap.id, v_invoice.party_id, 'Accounts payable (adjusted)',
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
$function$
;
