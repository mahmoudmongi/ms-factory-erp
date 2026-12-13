-- FIFO inventory costing (management decision 2026-12-13, audit ACC-H06 follow-up).
--
-- Problem: outbound stock movements were priced at the weighted average of
-- all remaining stock (sum(net value)/sum(net qty)). When a new purchase at a
-- higher price arrived, the average-and therefore the cost relieved on sales
-- of OLD units-rose, and Manager.io's imported "negative inventory clearing"
-- journals revalued remaining stock to the new price (GL 1320 vs subledger
-- gap of 677.32 on QA). FIFO is the correct costing here: old layers keep
-- their historical cost until they are physically sold; new purchases form
-- new layers at their own cost and never reprice old stock.
--
-- Design:
--   * public.stock_cost_layers is the single FIFO layer ledger, maintained by
--     an AFTER trigger on stock_movements: inbound movements create a layer
--     at their own unit_cost; outbound movements consume oldest layers first
--     (by quantity; the layer cost is informational because every pricing
--     site now prices through private.fifo_unit_cost); cost-only updates to a
--     movement (e.g. late production cost revaluation, ACC-H09) reprice its
--     layer.
--   * Opening layers seeded below: one layer per (warehouse, product,
--     variant) on hand at cutover, quantity = net on-hand, cost = residual
--     subledger average. GL inventory equals the subledger once the imported
--     Manager revaluation journals are reversed by the cutover journal posted
--     separately on QA, so opening layer value equals opening GL exactly and
--     no P&L restatement of history is booked. From cutover, receipts add
--     layers at actual cost and every outbound relief is FIFO, so GL, the
--     movement subledger and the layer ledger stay identical by construction.
--   * private.fifo_unit_cost(warehouse, product, variant, qty) peeks the
--     oldest layers and returns their weighted cost for qty units. Excess
--     over available layers (negative-stock episodes) is priced at the newest
--     remaining layer cost, or the latest inbound movement cost when no
--     layer remains, so pricing never falls back to a blended average of
--     unrelated newer purchases beyond the shortage itself.
--   * Seven pricing sites patched below (bodies taken from the live QA
--     definitions with only the weighted-average select replaced):
--     post_sales_invoice_impl (direct sales), apply_sales_delivery_posting,
--     issue_production_materials_impl, dispatch_subcontract_materials_impl,
--     apply_stock_transfer_posting, post_stock_count_impl,
--     record_quality_rework_materials_impl.
--   * public.inventory_fifo_aging now reads the layer ledger directly.
--
-- Known simplification: purchase returns relieve GL at their original
-- receipt-allocation cost while the layer trigger consumes oldest-first by
-- quantity; a purchase return of a specific newer receipt can therefore
-- shift layer composition (total quantity always correct; value drift is
-- bounded by the purchase-return volume and self-corrects as layers drain).

create table if not exists public.stock_cost_layers(
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  warehouse_id uuid not null references public.warehouses(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  variant_id uuid references public.product_variants(id) on delete cascade,
  quantity_remaining numeric not null default 0 check(quantity_remaining>=0),
  unit_cost numeric not null default 0,
  layer_date timestamptz not null default now(),
  source_movement_id uuid references public.stock_movements(id) on delete set null,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists stock_cost_layers_fifo_idx
  on public.stock_cost_layers(warehouse_id, product_id, variant_id, layer_date, created_at, id)
  where quantity_remaining>0;
create index if not exists stock_cost_layers_branch_idx
  on public.stock_cost_layers(branch_id, warehouse_id, product_id);
create unique index if not exists stock_cost_layers_source_movement_uidx
  on public.stock_cost_layers(source_movement_id) where source_movement_id is not null;
alter table public.stock_cost_layers enable row level security;
create policy stock_cost_layers_select on public.stock_cost_layers for select to authenticated
  using(private.has_any_permission(array['inventory.view','reports.view'], branch_id));

create or replace function private.stock_cost_layers_tg()
 returns trigger
 language plpgsql
 security definer
 set search_path=''
as $function$
declare
 v_layer record;
 v_remaining numeric;
begin
 if TG_OP='INSERT' then
  if NEW.quantity_in>0 then
   insert into public.stock_cost_layers(
     organization_id,branch_id,warehouse_id,product_id,variant_id,
     quantity_remaining,unit_cost,layer_date,source_movement_id)
   values(
     NEW.organization_id,NEW.branch_id,NEW.warehouse_id,NEW.product_id,NEW.variant_id,
     NEW.quantity_in,NEW.unit_cost,NEW.movement_date,NEW.id);
  elsif NEW.quantity_out>0 then
   v_remaining:=NEW.quantity_out;
   for v_layer in
    select id,quantity_remaining from public.stock_cost_layers
    where warehouse_id=NEW.warehouse_id and product_id=NEW.product_id
      and variant_id is not distinct from NEW.variant_id and quantity_remaining>0
    order by layer_date,created_at,id
    for update
   loop
    exit when v_remaining<=0;
    if v_layer.quantity_remaining<=v_remaining then
     v_remaining:=v_remaining-v_layer.quantity_remaining;
     update public.stock_cost_layers set quantity_remaining=0 where id=v_layer.id;
    else
     update public.stock_cost_layers set quantity_remaining=quantity_remaining-v_remaining where id=v_layer.id;
     v_remaining:=0;
    end if;
   end loop;
  end if;
  return NEW;
 elsif TG_OP='UPDATE' then
  if NEW.quantity_in>0 and NEW.unit_cost is distinct from OLD.unit_cost then
   update public.stock_cost_layers set unit_cost=NEW.unit_cost where source_movement_id=NEW.id;
  end if;
  return NEW;
 elsif TG_OP='DELETE' then
  delete from public.stock_cost_layers where source_movement_id=OLD.id;
  return OLD;
 end if;
 return null;
end;
$function$;

drop trigger if exists stock_cost_layers_tg on public.stock_movements;
create trigger stock_cost_layers_tg
 after insert or update or delete on public.stock_movements
 for each row execute function private.stock_cost_layers_tg();

-- Opening FIFO layers at cutover: net on-hand per warehouse/product/variant
-- at the residual subledger average (see header). No-op on a clean database.
insert into public.stock_cost_layers(
  organization_id,branch_id,warehouse_id,product_id,variant_id,
  quantity_remaining,unit_cost,layer_date)
select organization_id,branch_id,warehouse_id,product_id,variant_id,
  sum(quantity_in-quantity_out),
  case when sum(quantity_in-quantity_out)>0
       then greatest(0,sum((quantity_in-quantity_out)*unit_cost)/sum(quantity_in-quantity_out))
       else 0 end,
  now()
from public.stock_movements
group by organization_id,branch_id,warehouse_id,product_id,variant_id
having sum(quantity_in-quantity_out)>0.000001;

create or replace function private.fifo_unit_cost(
  p_warehouse_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_quantity numeric
) returns numeric
 language plpgsql
 stable
 security definer
 set search_path=''
as $function$
declare
 v_remaining numeric:=coalesce(p_quantity,0);
 v_total numeric:=0;
 v_last_cost numeric:=null;
 v_layer record;
begin
 if v_remaining<=0 then return 0; end if;
 for v_layer in
  select quantity_remaining,unit_cost from public.stock_cost_layers
  where warehouse_id=p_warehouse_id and product_id=p_product_id
    and variant_id is not distinct from p_variant_id and quantity_remaining>0
  order by layer_date,created_at,id
 loop
  v_last_cost:=v_layer.unit_cost;
  if v_layer.quantity_remaining>=v_remaining then
   v_total:=v_total+v_remaining*v_layer.unit_cost;
   v_remaining:=0;
   exit;
  end if;
  v_total:=v_total+v_layer.quantity_remaining*v_layer.unit_cost;
  v_remaining:=v_remaining-v_layer.quantity_remaining;
 end loop;
 if v_remaining>0 then
  if v_last_cost is null then
   select unit_cost into v_last_cost from public.stock_movements
   where warehouse_id=p_warehouse_id and product_id=p_product_id
     and variant_id is not distinct from p_variant_id and quantity_in>0
   order by movement_date desc,id desc
   limit 1;
  end if;
  v_total:=v_total+v_remaining*coalesce(v_last_cost,0);
 end if;
 return greatest(0,v_total/coalesce(p_quantity,0));
end;
$function$;
revoke all on function private.fifo_unit_cost(uuid,uuid,uuid,numeric) from public;
grant execute on function private.fifo_unit_cost(uuid,uuid,uuid,numeric) to authenticated;
revoke all on function private.stock_cost_layers_tg() from public;

-- Patched pricing sites: bodies copied from their last live definitions
-- with only the weighted-average select replaced by private.fifo_unit_cost.

-- post_sales_invoice_impl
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

-- apply_sales_delivery_posting
create or replace function private.apply_sales_delivery_posting()
returns trigger language plpgsql security definer set search_path=public,private,pg_temp as $$
declare
 v_line record; v_order public.documents%rowtype; v_available numeric; v_cost numeric;
 v_delivered numeric; v_ordered numeric; v_total_delivered numeric; v_lock_key text;
begin
 if old.status<>'draft' or new.status<>'posted' then raise exception 'Invalid sales delivery status transition' using errcode='22023'; end if;
 if auth.uid() is null or not private.has_permission('sales.post',new.branch_id) or not private.has_permission('inventory.move',new.branch_id) then
  raise exception 'You do not have permission to post customer deliveries' using errcode='42501'; end if;
 select * into v_order from public.documents where id=new.sales_order_id and document_type='sales_order' for update;
 if not found or v_order.status not in ('approved','partially_delivered') then raise exception 'Sales order is not open for delivery' using errcode='22023'; end if;
 if not exists(select 1 from public.sales_delivery_lines where delivery_id=new.id) then raise exception 'Delivery has no lines' using errcode='22023'; end if;
 for v_line in
  select dl.id,dl.quantity,ol.id order_line_id,ol.product_id,ol.variant_id,ol.quantity ordered_quantity,p.base_unit
  from public.sales_delivery_lines dl join public.document_lines ol on ol.id=dl.sales_order_line_id
  join public.products p on p.id=ol.product_id where dl.delivery_id=new.id
  order by ol.product_id,coalesce(ol.variant_id,'00000000-0000-0000-0000-000000000000'::uuid),dl.id
 loop
  if v_line.quantity<=0 or not exists(select 1 from public.products p where p.id=v_line.product_id and p.organization_id=new.organization_id and p.is_active) then
   raise exception 'Delivery contains an invalid product or quantity' using errcode='22023'; end if;
  v_lock_key:=new.warehouse_id::text||':'||v_line.product_id::text||':'||coalesce(v_line.variant_id::text,'');
  perform pg_advisory_xact_lock(hashtextextended(v_lock_key,0));
  select coalesce(sum(m.quantity_in-m.quantity_out),0) into v_available from public.stock_movements m
   where m.warehouse_id=new.warehouse_id and m.product_id=v_line.product_id and m.variant_id is not distinct from v_line.variant_id;
  if v_available<v_line.quantity then raise exception 'Insufficient stock for product %: available %, requested %',v_line.product_id,v_available,v_line.quantity using errcode='23514'; end if;
  v_cost:=private.fifo_unit_cost(new.warehouse_id,v_line.product_id,v_line.variant_id,v_line.quantity);
  select coalesce(sum(dl.quantity),0) into v_delivered from public.sales_delivery_lines dl join public.sales_deliveries d on d.id=dl.delivery_id
   where dl.sales_order_line_id=v_line.order_line_id and d.status='posted';
  if v_delivered>v_line.ordered_quantity then raise exception 'Total delivered quantity exceeds ordered quantity' using errcode='23514'; end if;
  insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
   quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base)
  values(new.organization_id,new.branch_id,new.warehouse_id,v_line.product_id,v_line.variant_id,new.delivery_date::timestamptz,
   'sales_delivery',0,v_line.quantity,v_cost,new.sales_order_id,auth.uid(),v_line.quantity,v_line.base_unit,1);
  insert into public.sales_delivery_costs(sales_delivery_line_id,sales_delivery_id,quantity,unit_cost,total_cost)
  values(v_line.id,new.id,v_line.quantity,v_cost,v_line.quantity*v_cost);
 end loop;
 select coalesce(sum(quantity),0) into v_ordered from public.document_lines where document_id=new.sales_order_id;
 select coalesce(sum(dl.quantity),0) into v_total_delivered from public.sales_delivery_lines dl join public.sales_deliveries d on d.id=dl.delivery_id
  where d.sales_order_id=new.sales_order_id and d.status='posted';
 update public.documents set status=case when v_total_delivered>=v_ordered then 'delivered' else 'partially_delivered' end where id=new.sales_order_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(new.organization_id,new.branch_id,auth.uid(),'sales_delivery.posted','sales_deliveries',new.id,
 jsonb_build_object('status','draft'),jsonb_build_object('status','posted','sales_order_id',new.sales_order_id));
 return new;
end $$;

-- issue_production_materials_impl
create or replace function private.issue_production_materials_impl(p_order_id uuid,p_warehouse_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_order public.production_orders%rowtype;v_mat public.production_order_materials%rowtype;v_qty numeric;v_available numeric;v_cost numeric;
 v_movement_id uuid;v_key text;v_factor numeric;v_source_unit text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id) or not private.has_permission('inventory.move',v_order.branch_id) then
  raise exception 'You do not have permission to issue production materials' using errcode='42501'; end if;
 if v_order.status not in ('released','in_progress') then raise exception 'Production order is not ready for material issue' using errcode='22023'; end if;
 if not exists(select 1 from public.warehouses w where w.id=p_warehouse_id and w.branch_id=v_order.branch_id and w.is_active) then
  raise exception 'Issue warehouse is invalid for this branch' using errcode='22023'; end if;
 for v_mat in select * from public.production_order_materials where production_order_id=p_order_id and issued_quantity<planned_quantity for update loop
  v_qty:=v_mat.planned_quantity-v_mat.issued_quantity;v_factor:=coalesce(v_mat.conversion_to_base,1);v_source_unit:=coalesce(v_mat.source_unit_code,v_mat.unit_code);
  if v_factor<=0 then raise exception 'Production material conversion must be positive' using errcode='23514'; end if;
  v_key:=p_warehouse_id::text||':'||v_mat.material_product_id::text||':'||coalesce(v_mat.variant_id::text,'');
  perform pg_advisory_xact_lock(hashtextextended(v_key,0));
  select coalesce(sum(quantity_in-quantity_out),0) into v_available from public.stock_movements
   where warehouse_id=p_warehouse_id and product_id=v_mat.material_product_id and variant_id is not distinct from v_mat.variant_id;
  if v_available<v_qty then raise exception 'Insufficient stock for production material %: available %, required %',v_mat.material_product_id,v_available,v_qty using errcode='23514'; end if;
  v_cost:=private.fifo_unit_cost(p_warehouse_id,v_mat.material_product_id,v_mat.variant_id,v_qty);
  insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
   quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,production_order_id,production_order_material_id)
  values(v_order.organization_id,v_order.branch_id,p_warehouse_id,v_mat.material_product_id,v_mat.variant_id,now(),'production_issue',
   0,v_qty,v_cost,auth.uid(),v_qty/v_factor,v_source_unit,v_factor,p_order_id,v_mat.id) returning id into v_movement_id;
  insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,
   quantity,unit_code,entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
  values(p_order_id,v_mat.id,'issued',v_mat.material_product_id,v_mat.variant_id,v_qty,v_mat.unit_code,v_qty/v_factor,v_source_unit,v_factor,
   v_cost,p_warehouse_id,v_movement_id,current_date,auth.uid());
  update public.production_order_materials set issued_quantity=issued_quantity+v_qty,unit_cost=v_cost where id=v_mat.id;
 end loop;
 update public.production_orders set status='in_progress' where id=p_order_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),'production_materials.issued','production_orders',p_order_id,
 jsonb_build_object('warehouse_id',p_warehouse_id));
end $$;

-- dispatch_subcontract_materials_impl
create or replace function private.dispatch_subcontract_materials_impl(p_job_id uuid,p_warehouse_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_job public.subcontract_jobs%rowtype;v_mat public.subcontract_job_materials%rowtype;v_qty numeric;v_available numeric;v_cost numeric;
 v_movement_id uuid;v_key text;v_factor numeric;v_source_unit text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_job from public.subcontract_jobs where id=p_job_id for update;
 if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
 if not private.has_permission('subcontracting.manage',v_job.branch_id) or not private.has_permission('inventory.move',v_job.branch_id) then
  raise exception 'You do not have permission to dispatch subcontract materials' using errcode='42501'; end if;
 if v_job.status not in ('draft','in_progress') then raise exception 'Subcontract job is not open for dispatch' using errcode='22023'; end if;
 if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_job.branch_id and is_active) then
  raise exception 'Dispatch warehouse is invalid' using errcode='22023'; end if;
 for v_mat in select * from public.subcontract_job_materials where subcontract_job_id=p_job_id and sent_quantity<planned_quantity for update loop
  v_qty:=v_mat.planned_quantity-v_mat.sent_quantity;v_factor:=coalesce(v_mat.conversion_to_base,1);v_source_unit:=coalesce(v_mat.source_unit_code,v_mat.unit_code);
  if v_factor<=0 then raise exception 'Subcontract material conversion must be positive' using errcode='23514'; end if;
  v_key:=p_warehouse_id::text||':'||v_mat.material_product_id::text||':'||coalesce(v_mat.variant_id::text,'');
  perform pg_advisory_xact_lock(hashtextextended(v_key,0));
  select coalesce(sum(quantity_in-quantity_out),0) into v_available from public.stock_movements
   where warehouse_id=p_warehouse_id and product_id=v_mat.material_product_id and variant_id is not distinct from v_mat.variant_id;
  if v_available<v_qty then raise exception 'Insufficient subcontract material stock: available %, required %',v_available,v_qty using errcode='23514'; end if;
  v_cost:=private.fifo_unit_cost(p_warehouse_id,v_mat.material_product_id,v_mat.variant_id,v_qty);
  insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
   quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,subcontract_job_id,subcontract_job_material_id)
  values(v_job.organization_id,v_job.branch_id,p_warehouse_id,v_mat.material_product_id,v_mat.variant_id,now(),'subcontract_sent',
   0,v_qty,v_cost,auth.uid(),v_qty/v_factor,v_source_unit,v_factor,p_job_id,v_mat.id) returning id into v_movement_id;
  insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
   entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
  values(p_job_id,'sent',v_mat.material_product_id,v_mat.variant_id,v_qty,v_mat.unit_code,v_qty/v_factor,v_source_unit,v_factor,
   v_cost,p_warehouse_id,v_movement_id,current_date,auth.uid());
  update public.subcontract_job_materials set sent_quantity=sent_quantity+v_qty,unit_cost=v_cost where id=v_mat.id;
 end loop;
 update public.subcontract_jobs set status='in_progress',sent_at=coalesce(sent_at,now()) where id=p_job_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract_materials.dispatched','subcontract_jobs',p_job_id,
 jsonb_build_object('warehouse_id',p_warehouse_id));
end $$;

-- apply_stock_transfer_posting
CREATE OR REPLACE FUNCTION private.apply_stock_transfer_posting()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_line public.stock_transfer_lines%rowtype;
  v_source_balance numeric;
  v_unit_cost numeric;
  v_base_quantity numeric;
  v_base_unit text;
  v_lock_key text;
begin
  if old.status not in ('draft','approved') or new.status <> 'posted' then
    raise exception 'Invalid stock transfer status transition' using errcode = '22023';
  end if;
  if auth.uid() is null or not private.has_permission('inventory.move', new.branch_id) then
    raise exception 'You do not have permission to post this transfer' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.branches b
    where b.id = new.branch_id and b.organization_id = new.organization_id
  ) then
    raise exception 'Transfer organization and branch do not match' using errcode = '22023';
  end if;
  if new.source_warehouse_id = new.destination_warehouse_id then
    raise exception 'Source and destination warehouses must differ' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.warehouses w
    where w.id = new.source_warehouse_id and w.branch_id = new.branch_id and w.is_active
  ) or not exists (
    select 1 from public.warehouses w
    where w.id = new.destination_warehouse_id and w.branch_id = new.branch_id and w.is_active
  ) then
    raise exception 'Both warehouses must be active and belong to the transfer branch' using errcode = '22023';
  end if;
  if not exists (select 1 from public.stock_transfer_lines l where l.transfer_id = new.id) then
    raise exception 'Transfer has no lines' using errcode = '22023';
  end if;

  for v_line in
    select * from public.stock_transfer_lines
    where transfer_id = new.id
    order by product_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid), id
  loop
    if v_line.entered_quantity <= 0 or v_line.conversion_to_base <= 0 then
      raise exception 'Transfer quantities and unit conversion must be positive' using errcode = '22023';
    end if;

    select p.base_unit into v_base_unit
    from public.products p
    where p.id = v_line.product_id and p.organization_id = new.organization_id and p.is_active;
    if not found then
      raise exception 'Transfer contains an invalid or inactive product' using errcode = '22023';
    end if;

    if v_line.unit_code = v_base_unit then
      if v_line.conversion_to_base <> 1 then
        raise exception 'Base unit conversion must equal one' using errcode = '22023';
      end if;
    elsif not exists (
      select 1 from public.product_units pu
      where pu.product_id = v_line.product_id
        and pu.unit_code = v_line.unit_code
        and pu.conversion_to_base = v_line.conversion_to_base
    ) then
      raise exception 'Unit conversion is not defined for this product' using errcode = '22023';
    end if;

    if v_line.variant_id is not null and not exists (
      select 1 from public.product_variants pv
      where pv.id = v_line.variant_id and pv.product_id = v_line.product_id
    ) then
      raise exception 'Transfer variant does not belong to its product' using errcode = '22023';
    end if;

    if new.source_warehouse_id::text < new.destination_warehouse_id::text then
      v_lock_key := new.source_warehouse_id::text || ':' || v_line.product_id::text || ':' || coalesce(v_line.variant_id::text,'');
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
      v_lock_key := new.destination_warehouse_id::text || ':' || v_line.product_id::text || ':' || coalesce(v_line.variant_id::text,'');
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
    else
      v_lock_key := new.destination_warehouse_id::text || ':' || v_line.product_id::text || ':' || coalesce(v_line.variant_id::text,'');
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
      v_lock_key := new.source_warehouse_id::text || ':' || v_line.product_id::text || ':' || coalesce(v_line.variant_id::text,'');
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
    end if;

    v_base_quantity := v_line.entered_quantity * v_line.conversion_to_base;
    select coalesce(sum(m.quantity_in - m.quantity_out),0)
      into v_source_balance
    from public.stock_movements m
    where m.warehouse_id = new.source_warehouse_id
      and m.product_id = v_line.product_id
      and m.variant_id is not distinct from v_line.variant_id;

    if v_source_balance < v_base_quantity then
      raise exception 'Insufficient stock for product %: available %, requested %',
        v_line.product_id, v_source_balance, v_base_quantity using errcode = '23514';
    end if;

    v_unit_cost:=private.fifo_unit_cost(new.source_warehouse_id,v_line.product_id,v_line.variant_id,v_base_quantity);


    insert into public.stock_movements (
      organization_id, branch_id, warehouse_id, product_id, variant_id,
      movement_date, movement_type, quantity_in, quantity_out, unit_cost,
      created_by, transfer_id, transfer_line_id, entered_quantity, unit_code, conversion_to_base
    ) values (
      new.organization_id, new.branch_id, new.source_warehouse_id, v_line.product_id, v_line.variant_id,
      new.transfer_date::timestamptz, 'transfer_out', 0, v_base_quantity, v_unit_cost,
      auth.uid(), new.id, v_line.id, v_line.entered_quantity, v_line.unit_code, v_line.conversion_to_base
    );

    insert into public.stock_movements (
      organization_id, branch_id, warehouse_id, product_id, variant_id,
      movement_date, movement_type, quantity_in, quantity_out, unit_cost,
      created_by, transfer_id, transfer_line_id, entered_quantity, unit_code, conversion_to_base
    ) values (
      new.organization_id, new.branch_id, new.destination_warehouse_id, v_line.product_id, v_line.variant_id,
      new.transfer_date::timestamptz, 'transfer_in', v_base_quantity, 0, v_unit_cost,
      auth.uid(), new.id, v_line.id, v_line.entered_quantity, v_line.unit_code, v_line.conversion_to_base
    );
  end loop;

  return new;
end;
$function$
;

-- post_stock_count_impl
create or replace function private.post_stock_count_impl(p_stock_count_id uuid)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_count public.stock_counts%rowtype;v_line public.stock_count_lines%rowtype;v_product public.products%rowtype;
 v_inventory_account uuid;v_adjustment_account uuid;v_lines jsonb:='[]'::jsonb;v_journal uuid;v_base_currency text;v_cost numeric;v_variance numeric;v_current_qty numeric;v_current_cost numeric;v_account_code text;v_adjustment_code text;v_total numeric:=0;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_count from public.stock_counts where id=p_stock_count_id for update;
 if not found then raise exception 'Stock count not found' using errcode='P0002'; end if;
 if v_count.status<>'counting' then raise exception 'Only an active count can be posted' using errcode='22023'; end if;
 if not private.has_permission('inventory.adjust',v_count.branch_id) or not private.has_permission('accounting.journal.create',v_count.branch_id) or not private.has_permission('accounting.journal.post',v_count.branch_id) then
  raise exception 'Inventory adjustment and accounting journal permissions are required' using errcode='42501'; end if;
 perform 1 from public.warehouses where id=v_count.warehouse_id and branch_id=v_count.branch_id for update;
 if exists(select 1 from public.stock_movements where warehouse_id=v_count.warehouse_id and movement_date>v_count.created_at and coalesce(stock_count_id,'00000000-0000-0000-0000-000000000000'::uuid)<>v_count.id) then
  raise exception 'Stock movements occurred after this count was opened. Cancel it and start a fresh count.' using errcode='23514'; end if;
 if not exists(select 1 from public.stock_count_lines where stock_count_id=v_count.id) then raise exception 'Add at least one stock count line' using errcode='23514'; end if;
 if exists(select 1 from public.stock_count_lines where stock_count_id=v_count.id and counted_quantity is null) then raise exception 'Enter counted quantity for every line before posting' using errcode='23514'; end if;
 select base_currency into v_base_currency from public.organizations where id=v_count.organization_id;
 for v_line in select * from public.stock_count_lines where stock_count_id=v_count.id order by id for update loop
  select coalesce(sum(quantity_in-quantity_out),0) into v_current_qty
   from public.stock_movements where warehouse_id=v_count.warehouse_id and product_id=v_line.product_id and variant_id is not distinct from v_line.variant_id;
  v_current_cost:=case when abs(v_current_qty)>0.000001 then private.fifo_unit_cost(v_count.warehouse_id,v_line.product_id,v_line.variant_id,v_current_qty) else 0 end;
  if abs(v_current_qty-v_line.system_quantity)>0.000001 then raise exception 'Stock changed after the count was opened for product %; refresh the count',v_line.product_id using errcode='23514'; end if;
  v_variance:=coalesce(v_line.counted_quantity,0)-v_line.system_quantity;
  if abs(v_variance)>0.000001 then
   select * into v_product from public.products where id=v_line.product_id;
   v_cost:=case when v_current_cost>0 then v_current_cost else v_line.unit_cost end;
   if v_cost<=0 then raise exception 'A positive unit cost is required for product % with no stock cost history',v_product.sku using errcode='23514'; end if;
   update public.stock_count_lines set unit_cost=v_cost where id=v_line.id;
   v_account_code:=case when v_product.product_kind in ('raw_material','accessory') then '1300' when v_product.product_kind='finished_good' then '1320' else '1330' end;
   v_adjustment_code:=case when v_variance>0 then '4900' else '6400' end;
   select id into v_inventory_account from public.chart_of_accounts where organization_id=v_count.organization_id and account_code=v_account_code and is_active and allow_posting;
   select id into v_adjustment_account from public.chart_of_accounts where organization_id=v_count.organization_id and account_code=v_adjustment_code and is_active and allow_posting;
   if v_inventory_account is null or v_adjustment_account is null then raise exception 'Configure active posting inventory account % and adjustment account % in the chart of accounts',v_account_code,v_adjustment_code using errcode='23514'; end if;
   v_total:=v_total+abs(v_variance)*v_cost;
   if v_variance>0 then
    v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_id',v_inventory_account,'debit',round(v_variance*v_cost,2),'credit',0,'currency_code',v_base_currency,'exchange_rate',1,'description','Stock count gain · '||v_product.sku),
     jsonb_build_object('account_id',v_adjustment_account,'debit',0,'credit',round(v_variance*v_cost,2),'currency_code',v_base_currency,'exchange_rate',1,'description','Stock count gain · '||v_product.sku));
   else
    v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_id',v_adjustment_account,'debit',round(abs(v_variance)*v_cost,2),'credit',0,'currency_code',v_base_currency,'exchange_rate',1,'description','Stock count shortage · '||v_product.sku),
     jsonb_build_object('account_id',v_inventory_account,'debit',0,'credit',round(abs(v_variance)*v_cost,2),'currency_code',v_base_currency,'exchange_rate',1,'description','Stock count shortage · '||v_product.sku));
   end if;
  end if;
 end loop;
 if jsonb_array_length(v_lines)>0 then
  v_journal:=private.create_journal_draft_impl(v_count.organization_id,v_count.branch_id,'JV-STOCK-'||v_count.count_number,v_count.count_date,'Stock count adjustment '||v_count.count_number,v_lines);
  perform private.post_journal_impl(v_journal);
 end if;
 for v_line in select * from public.stock_count_lines where stock_count_id=v_count.id and abs(coalesce(variance_quantity,0))>0.000001 order by id loop
  insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,stock_count_id,stock_count_line_id,journal_id)
  values(v_count.organization_id,v_count.branch_id,v_count.warehouse_id,v_line.product_id,v_line.variant_id,now(),'stock_count_adjustment',
   greatest(0,coalesce(v_line.variance_quantity,0)),greatest(0,-coalesce(v_line.variance_quantity,0)),v_line.unit_cost,auth.uid(),abs(v_line.variance_quantity),v_line.unit_code,1,v_count.id,v_line.id,v_journal);
 end loop;
 update public.stock_counts set status='posted',approved_by=auth.uid(),posted_at=now(),journal_id=v_journal where id=v_count.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_count.organization_id,v_count.branch_id,auth.uid(),'inventory.stock_count.posted','stock_counts',v_count.id,jsonb_build_object('journal_id',v_journal,'adjustment_value',v_total));
 return v_journal;
end;$function$;

-- record_quality_rework_materials_impl
create or replace function private.record_quality_rework_materials_impl(p_rework_order_id uuid,p_lines jsonb)
returns void
language plpgsql
security definer
set search_path=public,private,pg_temp
as $$
declare
 rw public.production_rework_orders%rowtype;
 ln jsonb;
 v_ref text;v_type text;v_product uuid;v_variant uuid;v_qty numeric;v_wh uuid;v_unit text;
 v_cost numeric;v_available numeric;v_issued numeric;v_used numeric;v_movement uuid;
 v_existing public.quality_rework_material_transactions%rowtype;v_movement_type text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then
  raise exception 'At least one rework material line is required' using errcode='22023';
 end if;
 select * into rw from public.production_rework_orders where id=p_rework_order_id for update;
 if not found then raise exception 'Rework order not found' using errcode='P0002'; end if;
 if not private.has_permission('quality.rework.manage',rw.branch_id) then
  raise exception 'Permission denied' using errcode='42501';
 end if;
 if rw.status not in ('open','in_progress') then raise exception 'Rework order is not open for material transactions' using errcode='22023'; end if;

 for ln in select value from jsonb_array_elements(p_lines) loop
  v_ref:=nullif(trim(ln->>'reference_code'),'');v_type:=ln->>'movement_type';
  v_product:=nullif(ln->>'product_id','')::uuid;v_variant:=nullif(ln->>'variant_id','')::uuid;
  v_qty:=nullif(ln->>'quantity','')::numeric;v_wh:=nullif(ln->>'warehouse_id','')::uuid;
  if v_ref is null or length(v_ref)>100 or v_type is null or v_type not in ('issued','returned','consumed','waste')
    or v_product is null or v_qty is null or v_qty<=0 then
   raise exception 'Rework material line is invalid' using errcode='22023';
  end if;
  select * into v_existing from public.quality_rework_material_transactions
  where rework_order_id=rw.id and reference_code=v_ref;
  if found then
   if v_existing.movement_type<>v_type or v_existing.product_id<>v_product
    or v_existing.variant_id is distinct from v_variant or v_existing.quantity<>v_qty
    or v_existing.warehouse_id is distinct from v_wh then
    raise exception 'Rework material reference was already used with different values' using errcode='23505';
   end if;
   continue;
  end if;
  select base_unit into v_unit from public.products
  where id=v_product and organization_id=rw.organization_id and is_active;
  if not found then raise exception 'Rework material product is inactive or outside the organization' using errcode='23503'; end if;
  if v_variant is not null and not exists(select 1 from public.product_variants where id=v_variant and product_id=v_product) then
   raise exception 'Rework material variant does not belong to the product' using errcode='23503';
  end if;

  if v_type='issued' then
   if v_wh is null or not exists(select 1 from public.warehouses where id=v_wh and branch_id=rw.branch_id and is_active) then
    raise exception 'A valid issue warehouse is required' using errcode='22023';
   end if;
   perform pg_advisory_xact_lock(hashtextextended(v_wh::text||':'||v_product::text||':'||coalesce(v_variant::text,''),0));
   select coalesce(sum(quantity_in-quantity_out),0) into v_available
   from public.stock_movements
   where warehouse_id=v_wh and product_id=v_product and variant_id is not distinct from v_variant;
   if v_available<v_qty then
    raise exception 'Insufficient stock for rework material: available %, required %',v_available,v_qty using errcode='23514';
   end if;
   v_cost:=private.fifo_unit_cost(v_wh,v_product,v_variant,v_qty);
   v_movement_type:=case when rw.source_type='production_order' then 'production_issue' else 'subcontract_sent' end;
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,
    production_order_id,subcontract_job_id,production_rework_order_id)
   values(rw.organization_id,rw.branch_id,v_wh,v_product,v_variant,now(),v_movement_type,0,v_qty,v_cost,auth.uid(),
    v_qty,v_unit,1,case when rw.source_type='production_order' then rw.source_id end,
    case when rw.source_type='subcontract_job' then rw.source_id end,rw.id)
   returning id into v_movement;
  elsif v_type='returned' then
   if v_wh is null or not exists(select 1 from public.warehouses where id=v_wh and branch_id=rw.branch_id and is_active) then
    raise exception 'A valid return warehouse is required' using errcode='22023';
   end if;
   select coalesce(sum(quantity),0),case when coalesce(sum(quantity),0)>0 then sum(quantity*unit_cost)/sum(quantity) else 0 end
   into v_issued,v_cost
   from public.quality_rework_material_transactions
   where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant and movement_type='issued';
   select coalesce(sum(quantity),0) into v_used
   from public.quality_rework_material_transactions
   where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant
     and movement_type in ('returned','consumed','waste');
   if v_issued-v_used<v_qty then raise exception 'Rework return exceeds the unaccounted issued balance' using errcode='23514'; end if;
   v_movement_type:=case when rw.source_type='production_order' then 'production_return' else 'subcontract_return' end;
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,
    production_order_id,subcontract_job_id,production_rework_order_id)
   values(rw.organization_id,rw.branch_id,v_wh,v_product,v_variant,now(),v_movement_type,v_qty,0,v_cost,auth.uid(),
    v_qty,v_unit,1,case when rw.source_type='production_order' then rw.source_id end,
    case when rw.source_type='subcontract_job' then rw.source_id end,rw.id)
   returning id into v_movement;
  else
   select coalesce(sum(quantity),0) into v_issued
   from public.quality_rework_material_transactions
   where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant and movement_type='issued';
   select coalesce(sum(quantity),0) into v_used
   from public.quality_rework_material_transactions
   where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant
     and movement_type in ('returned','consumed','waste');
   if v_issued-v_used<v_qty then raise exception 'Rework material usage exceeds the issued balance' using errcode='23514'; end if;
   select coalesce(sum(quantity*unit_cost)/nullif(sum(quantity),0),0) into v_cost
   from public.quality_rework_material_transactions
   where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant and movement_type='issued';
   v_movement:=null;v_wh:=null;
    -- Added (ACC-H08): waste leaves WIP to manufacturing scrap (7300)
    -- as soon as it is recorded. 'consumed' stays in 1310 and reaches
    -- finished goods through the receipt unit cost (see below).
    if v_type='waste' and v_cost>0 then
     perform private.create_manufacturing_journal(rw.organization_id,rw.branch_id,current_date,'Rework waste materials','7300','1310',round(v_qty*v_cost,4),rw.id);
    end if;
  end if;

  insert into public.quality_rework_material_transactions(
    rework_order_id,reference_code,movement_type,product_id,variant_id,quantity,unit_code,unit_cost,
    warehouse_id,stock_movement_id,transaction_date,notes,created_by
  ) values(rw.id,v_ref,v_type,v_product,v_variant,v_qty,v_unit,coalesce(v_cost,0),v_wh,v_movement,
    current_date,nullif(ln->>'notes',''),auth.uid());
 end loop;

 update public.production_rework_orders set status='in_progress' where id=rw.id and status='open';
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(rw.organization_id,rw.branch_id,auth.uid(),'quality.rework.materials_recorded','production_rework_orders',rw.id,
  jsonb_build_object('line_count',jsonb_array_length(p_lines)));
end;
$$;


-- FIFO aging report now reads the layer ledger (remaining layers only).
create or replace function public.inventory_fifo_aging(
  p_branch_id uuid,
  p_as_of_date date
)
returns table(
  warehouse_id uuid,
  warehouse_code text,
  warehouse_name_ar text,
  warehouse_name_en text,
  product_id uuid,
  sku text,
  product_name_ar text,
  product_name_en text,
  variant_id uuid,
  size_code text,
  color_code text,
  layer_date date,
  age_days integer,
  age_bucket text,
  quantity_remaining numeric,
  unit_cost numeric,
  inventory_value numeric,
  base_currency text
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare v_org uuid;v_currency text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_branch_id is null or p_as_of_date is null then raise exception 'Branch and as-of date are required' using errcode='22023'; end if;
  select b.organization_id,o.base_currency into v_org,v_currency from public.branches b join public.organizations o on o.id=b.organization_id where b.id=p_branch_id;
  if v_org is null then raise exception 'Branch not found' using errcode='P0002'; end if;
  if not private.has_any_permission(array['inventory.view','reports.view'],p_branch_id) then raise exception 'Inventory FIFO report permission required' using errcode='42501'; end if;
  return query
  select w.id,w.code,w.name_ar,w.name_en,p.id,p.sku,p.name_ar,p.name_en,l.variant_id,pv.size_code,pv.color_code,
    l.layer_date::date,(p_as_of_date-l.layer_date::date)::integer,
    case when p_as_of_date-l.layer_date::date<=30 then '0-30' when p_as_of_date-l.layer_date::date<=60 then '31-60'
      when p_as_of_date-l.layer_date::date<=90 then '61-90' else '90+' end,
    l.quantity_remaining,l.unit_cost,round(l.quantity_remaining*l.unit_cost,2),v_currency
  from public.stock_cost_layers l
  join public.warehouses w on w.id=l.warehouse_id and w.branch_id=p_branch_id
  join public.products p on p.id=l.product_id and p.organization_id=v_org
  left join public.product_variants pv on pv.id=l.variant_id
  where l.branch_id=p_branch_id and l.quantity_remaining>0
    and l.layer_date < (p_as_of_date::timestamp + interval '1 day')
  order by w.code,p.sku,l.variant_id,l.layer_date,l.created_at,l.id;
end;
$function$;
revoke all on function public.inventory_fifo_aging(uuid,date) from public,anon;
grant execute on function public.inventory_fifo_aging(uuid,date) to authenticated;
comment on function public.inventory_fifo_aging(uuid,date) is
'FIFO inventory aging by warehouse, item, variant and receipt layer, read from stock_cost_layers.';
