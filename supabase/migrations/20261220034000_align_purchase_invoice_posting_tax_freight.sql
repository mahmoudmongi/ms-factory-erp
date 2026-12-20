-- Forward-only Production parity fix for purchase invoice posting.
-- Preserve the Test-verified freight capitalization, tax-inclusive inventory
-- treatment, input VAT posting, and duplicate outsourced-service accrual guard.
-- Replaces a function only; no existing invoices, journals, stock or balances
-- are modified by this migration.
begin;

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

  insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
  values(v_journal_id,v_ap.account_code,v_ap.id,'Accounts payable',0,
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

commit;
