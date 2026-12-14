-- Purchase invoice freight & handling: capitalized into received inventory
-- cost (pro-rata over accepted lines, mirroring the header-discount spread)
-- with the credit booked to a dedicated Freight Payable account (2240).
-- The supplier payable (2100) is NOT increased: freight is accrued
-- separately and settled later. When freight_amount is 0 (every existing
-- invoice), posting behavior is byte-identical to before.
alter table public.documents
  add column if not exists freight_amount numeric not null default 0;

alter table public.documents
  drop constraint if exists documents_freight_amount_non_negative;
alter table public.documents
  add constraint documents_freight_amount_non_negative check (freight_amount >= 0);

insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance)
select o.id,'2240','شحن وبضائع مستحقة','Freight Payable','liability','credit'
from public.organizations o
where not exists (
  select 1 from public.chart_of_accounts c
  where c.organization_id=o.id and c.account_code='2240'
);

-- ---------------------------------------------------------------------------
-- One-step purchase invoice: accept + store freight, capitalize into the
-- allocation unit costs (same spread precedent as the header discount).
-- ---------------------------------------------------------------------------
create or replace function private.create_purchase_invoice_one_step_impl(
  p_organization_id uuid,
  p_branch_id uuid,
  p_party_id uuid,
  p_warehouse_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_currency_code text,
  p_exchange_rate numeric,
  p_lines jsonb,
  p_auto_stock_effect boolean default true,
  p_header_discount_amount numeric default 0,
  p_freight_amount numeric default 0
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice_id uuid;
  v_line jsonb;
  v_product public.products%rowtype;
  v_party public.parties%rowtype;
  v_warehouse public.warehouses%rowtype;
  v_line_id uuid;
  v_received numeric;
  v_accepted numeric;
  v_rejected numeric;
  v_price numeric;
  v_discount numeric;
  v_accepted_discount numeric;
  v_line_total numeric;
  v_unit_cost numeric;
  v_unit_code text;
  v_conversion numeric;
  v_total numeric := 0;
  v_auto_stock boolean := coalesce(p_auto_stock_effect,true);
  v_header_discount numeric := round(coalesce(p_header_discount_amount,0),2);
  v_freight numeric := round(coalesce(p_freight_amount,0),2);
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not exists (
    select 1 from public.branches b
    where b.id=p_branch_id and b.organization_id=p_organization_id
  ) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
  if not private.has_permission('purchases.create',p_branch_id) then
    raise exception 'Purchase create permission is required' using errcode='42501';
  end if;
  if v_auto_stock and (
       not private.has_permission('purchases.post',p_branch_id)
       or not private.has_permission('inventory.move',p_branch_id)
       or not private.has_permission('accounting.journal.post',p_branch_id)
     ) then
    raise exception 'Purchase post, inventory movement and journal posting permissions are required when stock effect is enabled' using errcode='42501';
  end if;
  if nullif(trim(p_invoice_number),'') is null or p_invoice_date is null
     or p_exchange_rate is null or p_exchange_rate <= 0
     or length(trim(coalesce(p_currency_code,''))) <> 3 then
    raise exception 'Purchase invoice header is invalid' using errcode='22023';
  end if;
  if v_header_discount < 0 then raise exception 'Purchase invoice header discount is invalid' using errcode='22023'; end if;
  if v_freight < 0 then raise exception 'Purchase invoice freight is invalid' using errcode='22023'; end if;
  select * into v_party from public.parties
  where id=p_party_id and organization_id=p_organization_id and is_active
    and party_kind in ('supplier','both','subcontractor');
  if not found then raise exception 'Select an active supplier in this organization' using errcode='22023'; end if;
  select * into v_warehouse from public.warehouses
  where id=p_warehouse_id and branch_id=p_branch_id and is_active;
  if not found then raise exception 'Select an active receiving warehouse in this branch' using errcode='22023'; end if;
  if not exists(select 1 from public.currencies where code=upper(p_currency_code) and is_active) then
    raise exception 'Invoice currency is not active' using errcode='22023';
  end if;
  if jsonb_typeof(coalesce(p_lines,'[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb)) = 0 then
    raise exception 'At least one purchase invoice line is required' using errcode='22023';
  end if;

  insert into public.documents(
    organization_id,branch_id,document_type,document_number,document_date,
    party_id,currency_code,exchange_rate,status,notes,created_by,header_discount_amount,freight_amount
  ) values (
    p_organization_id,p_branch_id,'purchase_invoice',upper(trim(p_invoice_number)),p_invoice_date,
    p_party_id,upper(p_currency_code),p_exchange_rate,'draft',
    case when v_auto_stock then 'Direct purchase invoice' else 'Direct purchase invoice (draft, no stock effect)' end,
    auth.uid(),v_header_discount,v_freight
  ) returning id into v_invoice_id;

  insert into public.purchase_invoices(document_id,purchase_order_id,warehouse_id)
  values(v_invoice_id,null,p_warehouse_id);

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_received := coalesce((v_line->>'received_quantity')::numeric,(v_line->>'quantity')::numeric,0);
    v_accepted := coalesce((v_line->>'accepted_quantity')::numeric,v_received);
    v_rejected := coalesce((v_line->>'rejected_quantity')::numeric,0);
    v_price := coalesce((v_line->>'unit_price')::numeric,0);
    v_discount := coalesce((v_line->>'discount_amount')::numeric,0);

    if v_received <= 0 or v_accepted < 0 or v_rejected < 0
       or v_received <> v_accepted+v_rejected
       or v_price < 0 or v_discount < 0 or v_discount > v_received*v_price then
      raise exception 'Received, accepted and rejected purchase quantities or price are invalid' using errcode='22023';
    end if;
    select * into v_product from public.products
    where id=(v_line->>'product_id')::uuid
      and organization_id=p_organization_id and is_active;
    if not found then raise exception 'Purchase invoice contains an inactive or unrelated product' using errcode='22023'; end if;
    v_unit_code := coalesce(nullif(trim(v_line->>'unit_code'),''),v_product.base_unit);
    v_conversion := coalesce(nullif(v_line->>'conversion_to_base','')::numeric,1);
    if v_conversion <= 0 or v_unit_code is null then
      raise exception 'Purchase invoice unit conversion is invalid' using errcode='22023';
    end if;
    if v_unit_code = v_product.base_unit then
      if v_conversion <> 1 then raise exception 'Base unit conversion must equal one' using errcode='22023'; end if;
    elsif not exists (
      select 1 from public.product_units pu
      where pu.product_id=v_product.id and pu.unit_code=v_unit_code
        and pu.is_purchase_unit and pu.conversion_to_base=v_conversion
    ) then raise exception 'Selected unit is not configured as a purchase unit for this product' using errcode='22023';
    end if;

    if nullif(v_line->>'variant_id','') is not null and not exists (
      select 1 from public.product_variants pv
      where pv.id=(v_line->>'variant_id')::uuid and pv.product_id=v_product.id
    ) then raise exception 'Purchase invoice variant does not belong to its product' using errcode='22023'; end if;

    if v_accepted > 0 then
      v_accepted_discount := round(v_discount*v_accepted/v_received,2);
      v_line_total := round(v_accepted*v_price-v_accepted_discount,2);
      if v_line_total <= 0 then raise exception 'Accepted purchase line value must be positive' using errcode='23514'; end if;
      v_unit_cost := round((v_line_total/(v_accepted*v_conversion))*p_exchange_rate,6);
      insert into public.document_lines(
        document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,
        received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base
      ) values (
        v_invoice_id,v_product.id,nullif(v_line->>'variant_id','')::uuid,
        v_accepted,v_price,v_accepted_discount,v_line_total,
        v_received,v_accepted,v_rejected,v_unit_code,v_conversion
      ) returning id into v_line_id;

      insert into public.purchase_invoice_allocations(
        invoice_line_id,receipt_line_id,quantity,unit_cost,unit_code,conversion_to_base
      ) values (
        v_line_id,null,v_accepted,v_unit_cost,v_unit_code,v_conversion
      );
      v_total := v_total+v_line_total;
    else
      -- Keep fully rejected lines visible on the invoice without creating stock or payable value.
      insert into public.document_lines(
        document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,
        received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base
      ) values (
        v_invoice_id,v_product.id,nullif(v_line->>'variant_id','')::uuid,
        v_received,v_price,0,0,v_received,0,v_rejected,v_unit_code,v_conversion
      );
    end if;
  end loop;

  if v_total <= 0 then raise exception 'Purchase invoice must contain at least one accepted item with a positive value' using errcode='23514'; end if;
  if v_header_discount >= v_total then
    raise exception 'Purchase invoice header discount must be less than the subtotal after line discounts' using errcode='23514';
  end if;
  if v_header_discount > 0 then
    -- Spread the header discount proportionally into accepted-line unit
    -- costs so stock is valued net and inventory cost equals the payable.
    update public.purchase_invoice_allocations a
    set unit_cost = round(a.unit_cost * ((v_total - v_header_discount) / v_total), 6)
    from public.document_lines il
    where il.id = a.invoice_line_id and il.document_id = v_invoice_id
      and a.unit_cost is not null;
  end if;
  if v_freight > 0 then
    -- Capitalize freight proportionally into accepted-line unit costs
    -- (same spread precedent as the header discount). The supplier payable
    -- stays at the goods total; post_purchase_invoice_impl credits the
    -- freight residual to Freight Payable (2240).
    update public.purchase_invoice_allocations a
    set unit_cost = round(a.unit_cost * ((v_total - v_header_discount + v_freight) / (v_total - v_header_discount)), 6)
    from public.document_lines il
    where il.id = a.invoice_line_id and il.document_id = v_invoice_id
      and a.unit_cost is not null;
  end if;
  if v_auto_stock then
    perform private.post_purchase_invoice_impl(v_invoice_id);
  end if;
  return v_invoice_id;
end
$function$;

create or replace function public.create_purchase_invoice_one_step(
  p_organization_id uuid,p_branch_id uuid,p_party_id uuid,p_warehouse_id uuid,
  p_invoice_number text,p_invoice_date date,p_currency_code text,p_exchange_rate numeric,p_lines jsonb,
  p_auto_stock_effect boolean default true,
  p_header_discount_amount numeric default 0,
  p_freight_amount numeric default 0
) returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.create_purchase_invoice_one_step_impl($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12); $function$;

revoke all on function private.create_purchase_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric,numeric) from public,anon;
grant execute on function private.create_purchase_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric,numeric) to authenticated,service_role;
revoke all on function public.create_purchase_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric,numeric) from public,anon;
grant execute on function public.create_purchase_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric,numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- Posting: accept the freight-capitalized inventory basis, credit the exact
-- freight residual to 2240, and suppress the purchase-discount line for
-- freight invoices (the residual IS the freight accrual there).
-- Body copied from 20261213140000 (tax dormant) with the freight terms added.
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
  -- Accept either valuation basis: inventory already net of the header
  -- discount (difference zero, the direct-invoice path) or still gross
  -- (difference equals the header discount, credited to 4910 below), or
  -- freight-capitalized (difference equals the freight base amount,
  -- credited to 2240 below).
  if abs(v_inventory_cost-v_base_total)>0.02
     and abs((v_inventory_cost-v_base_total)-round(v_header_discount*v_invoice.exchange_rate,2))>0.02
     and abs(v_inventory_cost-(v_base_total+v_freight_base))>0.02 then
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
      round(v_inventory_cost-v_base_total,2),v_base_currency,1);
  end if;
  v_discount_income := case when v_freight_base>0 then 0 else round(v_inventory_cost - v_base_total, 2) end;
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
$function$;

grant execute on function private.post_purchase_invoice_impl(uuid) to authenticated,service_role;
