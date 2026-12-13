-- ACC-C01 (management decision 2026-12-13): the entity is NOT currently
-- VAT-registered, so tax is built completely but DORMANT. With
-- organizations.tax_enabled = false (the default) every posting below is
-- byte-for-byte the pre-tax behaviour: no VAT journal lines, documents
-- .tax_amount stays 0, and all batch-1 header-discount tests pass unchanged.
-- When the entity registers, management flips tax_enabled (Settings ->
-- Company), sets default_tax_rate, and posting automatically:
--   sales:    exclusive -> Dr AR (net+VAT), Cr revenue (net/gross-up), Cr 2200
--             inclusive -> Dr AR (net incl. VAT), Cr revenue net of VAT, Cr 2200
--   purchase: exclusive -> Dr inventory (net), Dr 1210 input VAT, Cr AP (net+VAT)
--             inclusive -> Dr inventory (net of VAT), Dr 1210, Cr AP (incl.)
-- Per-product overrides: products.taxable = false exempts the product;
-- products.tax_rate_override replaces the organization default for that
-- product. The header discount is allocated pro-rata across rate groups.
-- Rates are never invented here: default_tax_rate defaults to 0 and an
-- enabled-but-zero rate simply posts no VAT lines.

alter table public.organizations
  add column if not exists tax_enabled boolean not null default false,
  add column if not exists default_tax_rate numeric(10,4) not null default 0
    check (default_tax_rate >= 0 and default_tax_rate <= 100),
  add column if not exists tax_prices_inclusive boolean not null default false;

comment on column public.organizations.tax_enabled is
  'ACC-C01: master VAT switch. False (default) = dormant, zero tax effect.';

alter table public.products
  add column if not exists taxable boolean not null default true,
  add column if not exists tax_rate_override numeric(10,4)
    check (tax_rate_override is null or (tax_rate_override >= 0 and tax_rate_override <= 100));

alter table public.documents
  add column if not exists tax_amount numeric(20,4) not null default 0 check (tax_amount >= 0),
  add column if not exists tax_rate_applied numeric(10,4) not null default 0
    check (tax_rate_applied >= 0 and tax_rate_applied <= 100);

-- Input VAT recoverable (asset, debit), sibling of 1200 where that parent
-- group exists; output VAT payable is the long-standing 2200 account.
insert into public.chart_of_accounts(
  organization_id,parent_account_id,account_code,name_ar,name_en,
  account_type,normal_balance,allow_posting,is_active
)
select t.organization_id,t.parent_account_id,'1210',
  'ضريبة قيمة مضافة قابلة للاسترداد','Input VAT Recoverable','asset','debit',true,true
from public.chart_of_accounts t
where t.account_code='1200'
  and not exists(select 1 from public.chart_of_accounts x
    where x.organization_id=t.organization_id and x.account_code='1210');

-- ---------------------------------------------------------------------------
-- Credit exposure: invoice total now includes stored VAT when tax was active
-- at posting (documents.tax_amount). Dormant orgs store 0 -> unchanged.
-- Body copied from 20261212150000 with the tax_amount term added.
-- ---------------------------------------------------------------------------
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
    select greatest(coalesce(sum(dl.line_total),0)-coalesce(d.header_discount_amount,0),0)
      + coalesce(d.tax_amount,0) as invoice_total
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

-- ---------------------------------------------------------------------------
-- Sales posting with dormant VAT. Body copied from 20261212150000 with the
-- VAT additions marked "-- Tax:". When tax is disabled v_tax_doc/v_tax_base
-- are 0 and every amount below reduces to the original header-discount logic.
-- ---------------------------------------------------------------------------
create or replace function private.post_sales_invoice_impl(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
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
  select * into v_discounts_account from public.chart_of_accounts where organization_id=v_invoice.organization_id and account_code='4110' and is_active and allow_posting;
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
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_ar.account_code,v_ar.id,'Accounts receivable',v_ar_debit,0,v_base_currency,1),
          (v_journal_id,v_revenue.account_code,v_revenue.id,'Sales revenue',0,v_revenue_credit,v_base_currency,1),
          (v_journal_id,v_discounts_account.account_code,v_discounts_account.id,'Sales discounts given',v_discounts_base,0,v_base_currency,1);
  else
    v_revenue_credit:=v_base_total
      - case when v_tax_inclusive then v_tax_base else 0 end;
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_ar.account_code,v_ar.id,'Accounts receivable',v_receivable_base,0,v_base_currency,1),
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

grant execute on function private.post_sales_invoice_impl(uuid) to authenticated,service_role;

-- ---------------------------------------------------------------------------
-- Purchase posting with dormant input VAT (+ ACC-H12 duplicate-service guard).
-- Body copied from 20261212150000 with the marked additions. Dormant orgs
-- post exactly as before (1210/2200 untouched, tax_amount stays 0).
-- ---------------------------------------------------------------------------
create or replace function private.post_purchase_invoice_impl(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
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
  -- Accept either valuation basis: inventory already net of the header
  -- discount (difference zero, the direct-invoice path) or still gross
  -- (difference equals the header discount, credited to 4910 below).
  if abs(v_inventory_cost-v_base_total)>0.02
     and abs((v_inventory_cost-v_base_total)-round(v_header_discount*v_invoice.exchange_rate,2))>0.02 then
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
  v_discount_income := round(v_inventory_cost - v_base_total, 2);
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
    jsonb_build_object('status','posted','journal_id',v_journal_id,'total',v_total,'header_discount',v_header_discount,'purchase_discounts_received',v_discount_income,'direct_invoice',v_meta.purchase_order_id is null,'tax_enabled',v_tax_enabled,'tax_amount',v_tax_doc));
end
$function$;

grant execute on function private.post_purchase_invoice_impl(uuid) to authenticated,service_role;

-- ---------------------------------------------------------------------------
-- Cash allocation validator: outstanding invoice total now also includes
-- documents.tax_amount (zero for dormant orgs and for all pre-tax history).
-- Body copied from 20261213123000 with the tax_amount terms added.
-- ---------------------------------------------------------------------------
create or replace function private.validate_cash_document_allocations_impl(p_cash_document_id uuid)
returns void
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_doc public.cash_documents%rowtype;
  v_alloc record;
  v_invoice public.documents%rowtype;
  v_sales public.sales_returns%rowtype;
  v_purchase public.purchase_returns%rowtype;
  v_total numeric;
  v_reserved numeric;
  v_paid_total numeric;
  v_return_total numeric;
  v_settled_total numeric;
  v_outstanding numeric;
  v_sum numeric:=0;
  v_expected text;
begin
  select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
  if not found then raise exception 'Cash voucher not found' using errcode='P0002'; end if;

  if v_doc.document_type in ('receipt','payment') then
   v_expected:=case when v_doc.document_type='receipt' then 'sales_invoice' else 'purchase_invoice' end;
   for v_alloc in select invoice_document_id,allocated_amount from public.cash_document_allocations where cash_document_id=v_doc.id loop
    select * into v_invoice from public.documents d where d.id=v_alloc.invoice_document_id
     and d.organization_id=v_doc.organization_id and d.branch_id=v_doc.branch_id
     and d.party_id=v_doc.party_id and d.document_type=v_expected and d.status='posted'
     and d.currency_code=v_doc.currency_code for update;
    if not found then raise exception 'Allocated invoice is no longer eligible for settlement' using errcode='23514'; end if;
    if abs(v_invoice.exchange_rate-v_doc.exchange_rate)>0.000001 then
     raise exception 'Invoice and voucher exchange rates differ' using errcode='23514';
    end if;
    select greatest(coalesce(sum(line_total),0)-coalesce(v_invoice.header_discount_amount,0)
      +coalesce(v_invoice.tax_amount,0),0) into v_total from public.document_lines where document_id=v_invoice.id;
    select coalesce(sum(a.allocated_amount),0) into v_reserved from public.cash_document_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     where a.invoice_document_id=v_invoice.id and cd.id<>v_doc.id and cd.status in ('draft','approved','posted');

    if v_doc.document_type='receipt' then
     select coalesce(sum(r.total_amount),0) into v_return_total
     from public.sales_returns r where r.sales_invoice_document_id=v_invoice.id and r.status='posted';
     select coalesce(sum(a.allocated_amount),0) into v_settled_total
     from public.cash_document_return_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     join public.sales_returns r on r.id=a.sales_return_id
     where r.sales_invoice_document_id=v_invoice.id and cd.status in ('draft','approved','posted');
    else
     select coalesce(sum(r.total_amount),0) into v_return_total
     from public.purchase_returns r where r.purchase_invoice_document_id=v_invoice.id and r.status='posted';
     select coalesce(sum(a.allocated_amount),0) into v_settled_total
     from public.cash_document_return_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     join public.purchase_returns r on r.id=a.purchase_return_id
     where r.purchase_invoice_document_id=v_invoice.id and cd.status in ('draft','approved','posted');
    end if;

    v_outstanding:=v_total-v_reserved-v_return_total+v_settled_total;
    if v_alloc.allocated_amount>greatest(0,v_outstanding)+0.005 then
     raise exception 'Invoice outstanding balance changed after returns or settlements; review the allocation (remaining %)',greatest(0,v_outstanding) using errcode='23514';
    end if;
    v_sum:=v_sum+v_alloc.allocated_amount;
   end loop;
  else
   if v_doc.document_type not in ('customer_refund','supplier_refund') then
    raise exception 'Unsupported cash voucher type' using errcode='22023';
   end if;
   for v_alloc in
    select sales_return_id,purchase_return_id,allocated_amount
    from public.cash_document_return_allocations where cash_document_id=v_doc.id
   loop
    if v_doc.document_type='customer_refund' then
     if v_alloc.sales_return_id is null or v_alloc.purchase_return_id is not null then
      raise exception 'Customer refund must allocate to a customer sales return' using errcode='23514';
     end if;
     select * into v_sales from public.sales_returns
     where id=v_alloc.sales_return_id and organization_id=v_doc.organization_id
       and branch_id=v_doc.branch_id and party_id=v_doc.party_id and status='posted'
       and currency_code=v_doc.currency_code and journal_id is not null
     for update;
     if not found or abs(v_sales.exchange_rate-v_doc.exchange_rate)>0.000001 then
      raise exception 'Customer return credit note is no longer eligible for refund' using errcode='23514';
     end if;
     select coalesce(sum(a.allocated_amount),0) into v_reserved
     from public.cash_document_return_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
     where a.sales_return_id=v_sales.id and cd.id<>v_doc.id and cd.status in ('draft','approved','posted');
     if v_alloc.allocated_amount>v_sales.total_amount-v_reserved+0.005 then
      raise exception 'Customer refund exceeds the remaining credit note balance' using errcode='23514';
     end if;

     select greatest(coalesce(sum(line_total),0)-coalesce((select header_discount_amount from public.documents where id=v_sales.sales_invoice_document_id),0)
       +coalesce((select tax_amount from public.documents where id=v_sales.sales_invoice_document_id),0),0) into v_total
     from public.document_lines where document_id=v_sales.sales_invoice_document_id;
     select coalesce(sum(a.allocated_amount),0) into v_paid_total
     from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
     where a.invoice_document_id=v_sales.sales_invoice_document_id and cd.document_type='receipt' and cd.status='posted';
     select coalesce(sum(r.total_amount),0) into v_return_total
     from public.sales_returns r where r.sales_invoice_document_id=v_sales.sales_invoice_document_id and r.status='posted';
     select coalesce(sum(a.allocated_amount),0) into v_settled_total
     from public.cash_document_return_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     join public.sales_returns r on r.id=a.sales_return_id
     where r.sales_invoice_document_id=v_sales.sales_invoice_document_id and cd.status in ('draft','approved','posted');
     if v_settled_total>greatest(0,v_paid_total+v_return_total-v_total)+0.005 then
      raise exception 'Customer refund exceeds the paid credit balance; available %',greatest(0,v_paid_total+v_return_total-v_total) using errcode='23514';
     end if;
    else
     if v_alloc.purchase_return_id is null or v_alloc.sales_return_id is not null then
      raise exception 'Supplier refund must allocate to a supplier purchase return' using errcode='23514';
     end if;
     select * into v_purchase from public.purchase_returns
     where id=v_alloc.purchase_return_id and organization_id=v_doc.organization_id
       and branch_id=v_doc.branch_id and party_id=v_doc.party_id and status='posted'
       and currency_code=v_doc.currency_code and journal_id is not null
     for update;
     if not found or abs(v_purchase.exchange_rate-v_doc.exchange_rate)>0.000001 then
      raise exception 'Supplier return credit note is no longer eligible for collection' using errcode='23514';
     end if;
     select coalesce(sum(a.allocated_amount),0) into v_reserved
     from public.cash_document_return_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
     where a.purchase_return_id=v_purchase.id and cd.id<>v_doc.id and cd.status in ('draft','approved','posted');
     if v_alloc.allocated_amount>v_purchase.total_amount-v_reserved+0.005 then
      raise exception 'Supplier refund collection exceeds the remaining credit note balance' using errcode='23514';
     end if;

     select greatest(coalesce(sum(line_total),0)-coalesce((select header_discount_amount from public.documents where id=v_purchase.purchase_invoice_document_id),0)
       +coalesce((select tax_amount from public.documents where id=v_purchase.purchase_invoice_document_id),0),0) into v_total
     from public.document_lines where document_id=v_purchase.purchase_invoice_document_id;
     select coalesce(sum(a.allocated_amount),0) into v_paid_total
     from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
     where a.invoice_document_id=v_purchase.purchase_invoice_document_id and cd.document_type='payment' and cd.status='posted';
     select coalesce(sum(r.total_amount),0) into v_return_total
     from public.purchase_returns r where r.purchase_invoice_document_id=v_purchase.purchase_invoice_document_id and r.status='posted';
     select coalesce(sum(a.allocated_amount),0) into v_settled_total
     from public.cash_document_return_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     join public.purchase_returns r on r.id=a.purchase_return_id
     where r.purchase_invoice_document_id=v_purchase.purchase_invoice_document_id and cd.status in ('draft','approved','posted');
     if v_settled_total>greatest(0,v_paid_total+v_return_total-v_total)+0.005 then
      raise exception 'Supplier refund collection exceeds the paid credit balance; available %',greatest(0,v_paid_total+v_return_total-v_total) using errcode='23514';
     end if;
    end if;
    v_sum:=v_sum+v_alloc.allocated_amount;
   end loop;
  end if;

  if round(v_sum,2)<>round(v_doc.amount,2) or v_sum<=0 then
   raise exception 'Voucher allocations do not equal voucher amount' using errcode='23514';
  end if;
 end
$function$;
grant execute on function private.validate_cash_document_allocations_impl(uuid) to authenticated;
