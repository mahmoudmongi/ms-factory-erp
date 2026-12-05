-- True direct sales and purchase invoices.
-- Legacy invoices keep their order/receipt references; new direct invoices do not create hidden intermediate documents.
-- All posting effects remain in one database transaction and are serialized per warehouse/product/variant.

alter table public.sales_invoices
  alter column sales_order_id drop not null,
  add column if not exists warehouse_id uuid references public.warehouses(id);

alter table public.purchase_invoices
  alter column purchase_order_id drop not null,
  add column if not exists warehouse_id uuid references public.warehouses(id);

alter table public.sales_invoice_allocations
  alter column delivery_line_id drop not null,
  add column if not exists unit_cost numeric(20,6);

alter table public.purchase_invoice_allocations
  alter column receipt_line_id drop not null,
  add column if not exists unit_cost numeric(20,6),
  add column if not exists unit_code text references public.units_of_measure(code),
  add column if not exists conversion_to_base numeric(20,8);

alter table public.sales_return_lines
  alter column delivery_line_id drop not null;

alter table public.purchase_return_lines
  alter column receipt_line_id drop not null;

alter table public.document_lines
  add column if not exists received_quantity numeric(20,4),
  add column if not exists accepted_quantity numeric(20,4),
  add column if not exists rejected_quantity numeric(20,4);

do $$
begin
  if not exists (select 1 from pg_constraint where conname='sales_invoices_warehouse_id_fkey') then
    alter table public.sales_invoices add constraint sales_invoices_warehouse_id_fkey
      foreign key (warehouse_id) references public.warehouses(id);
  end if;
  if not exists (select 1 from pg_constraint where conname='purchase_invoices_warehouse_id_fkey') then
    alter table public.purchase_invoices add constraint purchase_invoices_warehouse_id_fkey
      foreign key (warehouse_id) references public.warehouses(id);
  end if;
  if not exists (select 1 from pg_constraint where conname='purchase_invoice_allocations_conversion_check') then
    alter table public.purchase_invoice_allocations add constraint purchase_invoice_allocations_conversion_check
      check (conversion_to_base is null or conversion_to_base > 0);
  end if;
  if not exists (select 1 from pg_constraint where conname='purchase_invoice_allocations_unit_cost_check') then
    alter table public.purchase_invoice_allocations add constraint purchase_invoice_allocations_unit_cost_check
      check (unit_cost is null or unit_cost >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname='sales_invoice_allocations_unit_cost_check') then
    alter table public.sales_invoice_allocations add constraint sales_invoice_allocations_unit_cost_check
      check (unit_cost is null or unit_cost >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname='document_lines_purchase_quantities_check') then
    alter table public.document_lines add constraint document_lines_purchase_quantities_check
      check (
        received_quantity is null
        or (
          received_quantity > 0
          and accepted_quantity is not null
          and rejected_quantity is not null
          and accepted_quantity >= 0
          and rejected_quantity >= 0
          and received_quantity = accepted_quantity + rejected_quantity
        )
      );
  end if;
end
$$;

create or replace function private.create_sales_invoice_one_step_impl(
  p_organization_id uuid,
  p_branch_id uuid,
  p_party_id uuid,
  p_warehouse_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_currency_code text,
  p_exchange_rate numeric,
  p_lines jsonb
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
  v_quantity numeric;
  v_price numeric;
  v_discount numeric;
  v_line_total numeric;
  v_total numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not exists (
    select 1 from public.branches b
    where b.id=p_branch_id and b.organization_id=p_organization_id
  ) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
  if not private.has_permission('sales.create',p_branch_id)
     or not private.has_permission('sales.post',p_branch_id)
     or not private.has_permission('inventory.move',p_branch_id)
     or not private.has_permission('accounting.journal.post',p_branch_id) then
    raise exception 'Sales create/post, inventory movement and journal posting permissions are required' using errcode='42501';
  end if;
  if nullif(trim(p_invoice_number),'') is null or p_invoice_date is null
     or p_exchange_rate is null or p_exchange_rate <= 0
     or length(trim(coalesce(p_currency_code,''))) <> 3 then
    raise exception 'Sales invoice header is invalid' using errcode='22023';
  end if;
  select * into v_party from public.parties
  where id=p_party_id and organization_id=p_organization_id and is_active
    and party_kind in ('customer','both');
  if not found then raise exception 'Select an active customer in this organization' using errcode='22023'; end if;
  select * into v_warehouse from public.warehouses
  where id=p_warehouse_id and branch_id=p_branch_id and is_active;
  if not found then raise exception 'Select an active warehouse in this branch' using errcode='22023'; end if;
  if not exists(select 1 from public.currencies where code=upper(p_currency_code) and is_active) then
    raise exception 'Invoice currency is not active' using errcode='22023';
  end if;
  if jsonb_typeof(coalesce(p_lines,'[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb)) = 0 then
    raise exception 'At least one sales invoice line is required' using errcode='22023';
  end if;

  insert into public.documents(
    organization_id,branch_id,document_type,document_number,document_date,
    party_id,currency_code,exchange_rate,status,notes,created_by
  ) values (
    p_organization_id,p_branch_id,'sales_invoice',upper(trim(p_invoice_number)),p_invoice_date,
    p_party_id,upper(p_currency_code),p_exchange_rate,'draft','Direct sales invoice',auth.uid()
  ) returning id into v_invoice_id;

  insert into public.sales_invoices(document_id,sales_order_id,warehouse_id)
  values(v_invoice_id,null,p_warehouse_id);

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_quantity := coalesce((v_line->>'quantity')::numeric,0);
    v_price := coalesce((v_line->>'unit_price')::numeric,0);
    v_discount := coalesce((v_line->>'discount_amount')::numeric,0);
    if v_quantity <= 0 or v_price < 0 or v_discount < 0 or v_discount > v_quantity*v_price then
      raise exception 'Sales invoice line quantity, price or discount is invalid' using errcode='22023';
    end if;

    select * into v_product from public.products
    where id=(v_line->>'product_id')::uuid
      and organization_id=p_organization_id and is_active;
    if not found then raise exception 'Sales invoice contains an inactive or unrelated product' using errcode='22023'; end if;
    if nullif(v_line->>'variant_id','') is not null and not exists (
      select 1 from public.product_variants pv
      where pv.id=(v_line->>'variant_id')::uuid and pv.product_id=v_product.id
    ) then raise exception 'Sales invoice variant does not belong to its product' using errcode='22023'; end if;

    v_line_total := round(v_quantity*v_price-v_discount,2);
    v_total := v_total+v_line_total;
    insert into public.document_lines(
      document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total
    ) values (
      v_invoice_id,v_product.id,nullif(v_line->>'variant_id','')::uuid,
      v_quantity,v_price,v_discount,v_line_total
    ) returning id into v_line_id;

    insert into public.sales_invoice_allocations(invoice_line_id,delivery_line_id,quantity)
    values(v_line_id,null,v_quantity);
  end loop;

  if v_total <= 0 then raise exception 'Sales invoice total must be positive' using errcode='23514'; end if;
  perform private.post_sales_invoice_impl(v_invoice_id);
  return v_invoice_id;
end
$function$;

create or replace function private.create_purchase_invoice_one_step_impl(
  p_organization_id uuid,
  p_branch_id uuid,
  p_party_id uuid,
  p_warehouse_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_currency_code text,
  p_exchange_rate numeric,
  p_lines jsonb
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
  v_total numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not exists (
    select 1 from public.branches b
    where b.id=p_branch_id and b.organization_id=p_organization_id
  ) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
  if not private.has_permission('purchases.create',p_branch_id)
     or not private.has_permission('purchases.post',p_branch_id)
     or not private.has_permission('inventory.move',p_branch_id)
     or not private.has_permission('accounting.journal.post',p_branch_id) then
    raise exception 'Purchase create/post, inventory movement and journal posting permissions are required' using errcode='42501';
  end if;
  if nullif(trim(p_invoice_number),'') is null or p_invoice_date is null
     or p_exchange_rate is null or p_exchange_rate <= 0
     or length(trim(coalesce(p_currency_code,''))) <> 3 then
    raise exception 'Purchase invoice header is invalid' using errcode='22023';
  end if;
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
    party_id,currency_code,exchange_rate,status,notes,created_by
  ) values (
    p_organization_id,p_branch_id,'purchase_invoice',upper(trim(p_invoice_number)),p_invoice_date,
    p_party_id,upper(p_currency_code),p_exchange_rate,'draft','Direct purchase invoice',auth.uid()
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
    if nullif(v_line->>'variant_id','') is not null and not exists (
      select 1 from public.product_variants pv
      where pv.id=(v_line->>'variant_id')::uuid and pv.product_id=v_product.id
    ) then raise exception 'Purchase invoice variant does not belong to its product' using errcode='22023'; end if;

    if v_accepted > 0 then
      v_accepted_discount := round(v_discount*v_accepted/v_received,2);
      v_line_total := round(v_accepted*v_price-v_accepted_discount,2);
      if v_line_total <= 0 then raise exception 'Accepted purchase line value must be positive' using errcode='23514'; end if;
      v_unit_cost := round((v_line_total/v_accepted)*p_exchange_rate,6);
      insert into public.document_lines(
        document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,
        received_quantity,accepted_quantity,rejected_quantity
      ) values (
        v_invoice_id,v_product.id,nullif(v_line->>'variant_id','')::uuid,
        v_accepted,v_price,v_accepted_discount,v_line_total,
        v_received,v_accepted,v_rejected
      ) returning id into v_line_id;

      insert into public.purchase_invoice_allocations(
        invoice_line_id,receipt_line_id,quantity,unit_cost,unit_code,conversion_to_base
      ) values (
        v_line_id,null,v_accepted,v_unit_cost,v_product.base_unit,1
      );
      v_total := v_total+v_line_total;
    else
      -- Keep fully rejected lines visible on the invoice without creating stock or payable value.
      insert into public.document_lines(
        document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,
        received_quantity,accepted_quantity,rejected_quantity
      ) values (
        v_invoice_id,v_product.id,nullif(v_line->>'variant_id','')::uuid,
        v_received,v_price,0,0,v_received,0,v_rejected
      );
    end if;
  end loop;

  if v_total <= 0 then raise exception 'Purchase invoice must contain at least one accepted item with a positive value' using errcode='23514'; end if;
  perform private.post_purchase_invoice_impl(v_invoice_id);
  return v_invoice_id;
end
$function$;

create or replace function private.post_sales_invoice_impl(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.sales_invoices%rowtype;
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
      select a.id as allocation_id,a.quantity,il.product_id,il.variant_id,p.base_unit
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
      if v_available < v_row.quantity then
        raise exception 'Insufficient stock for product %: available %, requested %',
          v_row.product_id,v_available,v_row.quantity using errcode='23514';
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
        v_invoice.document_date::timestamptz,'sales_invoice',0,v_row.quantity,v_cost,
        p_invoice_id,auth.uid(),v_row.quantity,v_row.base_unit,1
      );
    end loop;
    select coalesce(sum(a.quantity*a.unit_cost),0) into v_cogs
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
        sum(a.quantity*coalesce(a.unit_cost,c.unit_cost)) as amount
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
  v_base_total numeric;
  v_inventory_cost numeric;
  v_period_count integer;
  v_journal_id uuid;
  v_base_currency text;
  v_ap public.chart_of_accounts%rowtype;
  v_inv public.chart_of_accounts%rowtype;
  v_row record;
  v_lock_key text;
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

  select coalesce(sum(line_total),0) into v_total
  from public.document_lines where document_id=p_invoice_id;
  if v_total<=0 then raise exception 'Supplier invoice total must be positive' using errcode='23514'; end if;
  v_base_total:=round(v_total*v_invoice.exchange_rate,2);
  if abs(v_base_total-v_inventory_cost)>0.02 then
    raise exception 'Supplier invoice value differs from accepted inventory cost; resolve price variance before posting' using errcode='23514';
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

  insert into public.journals(organization_id,branch_id,journal_number,journal_date,description,status,created_by)
  values(v_invoice.organization_id,v_invoice.branch_id,'PI-JV-'||v_invoice.document_number,
    v_invoice.document_date,'Supplier invoice '||v_invoice.document_number,'draft',auth.uid())
  returning id into v_journal_id;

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
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_inv.account_code,v_inv.id,'Accepted inventory received',v_row.amount,0,v_base_currency,1);
  end loop;

  insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
  values(v_journal_id,v_ap.account_code,v_ap.id,'Accounts payable',0,v_base_total,v_base_currency,1);
  perform private.post_journal_impl(v_journal_id);
  update public.stock_movements set journal_id=v_journal_id
    where source_document_id=p_invoice_id and movement_type='purchase_invoice' and journal_id is null;
  update public.documents set status='posted' where id=p_invoice_id;
  update public.purchase_invoices set journal_id=v_journal_id,posted_at=now() where document_id=p_invoice_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_invoice.organization_id,v_invoice.branch_id,auth.uid(),'purchase_invoice.posted','documents',p_invoice_id,
    jsonb_build_object('status','draft'),
    jsonb_build_object('status','posted','journal_id',v_journal_id,'total',v_total,'direct_invoice',v_meta.purchase_order_id is null));
end
$function$;

create or replace function private.create_sales_return_draft_impl(
  p_invoice_document_id uuid,
  p_return_number text,
  p_return_date date,
  p_warehouse_id uuid,
  p_lines jsonb,
  p_reason text,
  p_notes text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.sales_invoices%rowtype;
  v_id uuid;
  v_line jsonb;
  v_alloc record;
  v_qty numeric;
  v_accepted numeric;
  v_rejected numeric;
  v_reserved numeric;
  v_unit_price numeric;
  v_line_total numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_invoice from public.documents
  where id=p_invoice_document_id and document_type='sales_invoice' and status='posted' for share;
  if not found then raise exception 'Posted sales invoice not found' using errcode='P0002'; end if;
  if not private.has_permission('sales.manage',v_invoice.branch_id)
     or not private.has_permission('inventory.move',v_invoice.branch_id) then
    raise exception 'Sales and inventory permissions are required to create a return' using errcode='42501';
  end if;
  select * into v_meta from public.sales_invoices where document_id=p_invoice_document_id;
  if not found then raise exception 'Sales invoice metadata is missing' using errcode='23514'; end if;
  if v_invoice.party_id is null then raise exception 'Sales return requires an identified customer on the original invoice' using errcode='23514'; end if;
  if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_invoice.branch_id and is_active) then
    raise exception 'Return warehouse must be active in the invoice branch' using errcode='22023';
  end if;
  if nullif(trim(p_return_number),'') is null or jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then
    raise exception 'Return number and lines are required' using errcode='22023';
  end if;

  insert into public.sales_returns(
    organization_id,branch_id,return_number,sales_invoice_document_id,party_id,
    warehouse_id,return_date,currency_code,exchange_rate,reason,notes,created_by
  ) values (
    v_invoice.organization_id,v_invoice.branch_id,upper(trim(p_return_number)),p_invoice_document_id,
    v_invoice.party_id,p_warehouse_id,coalesce(p_return_date,current_date),v_invoice.currency_code,
    v_invoice.exchange_rate,p_reason,p_notes,auth.uid()
  ) returning id into v_id;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    if v_meta.sales_order_id is null then
      select a.quantity as allocated_quantity,a.delivery_line_id,il.product_id,il.variant_id,
        il.quantity as invoice_line_quantity,il.line_total,a.unit_cost
      into v_alloc
      from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where a.id=(v_line->>'allocation_id')::uuid and il.document_id=p_invoice_document_id
      for update of a;
      if not found or v_alloc.delivery_line_id is not null or v_alloc.unit_cost is null then
        raise exception 'Return line does not belong to this posted direct invoice or has no saved cost' using errcode='22023';
      end if;
    else
      select a.quantity as allocated_quantity,a.delivery_line_id,il.product_id,il.variant_id,
        il.quantity as invoice_line_quantity,il.line_total,dl.quantity as delivered_quantity,
        sd.sales_order_id,c.unit_cost
      into v_alloc
      from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      join public.sales_delivery_lines dl on dl.id=a.delivery_line_id
      join public.sales_deliveries sd on sd.id=dl.delivery_id
      join public.document_lines ol on ol.id=dl.sales_order_line_id
        and ol.product_id=il.product_id and ol.variant_id is not distinct from il.variant_id
      left join public.sales_delivery_costs c on c.sales_delivery_line_id=dl.id
      where a.id=(v_line->>'allocation_id')::uuid and il.document_id=p_invoice_document_id
        and sd.status='posted' and sd.sales_order_id=v_meta.sales_order_id
      for update of a;
      if not found then raise exception 'Return line does not belong to this posted invoice and delivery' using errcode='22023'; end if;
    end if;

    v_qty:=coalesce((v_line->>'returned_quantity')::numeric,0);
    v_accepted:=coalesce((v_line->>'accepted_quantity')::numeric,0);
    v_rejected:=coalesce((v_line->>'rejected_quantity')::numeric,0);
    if v_qty<=0 or v_accepted<0 or v_rejected<0 or v_accepted+v_rejected<>v_qty then
      raise exception 'Returned quantity must equal accepted plus rejected quantities' using errcode='23514';
    end if;
    if v_accepted>0 and v_alloc.unit_cost is null then
      raise exception 'Original sales cost is unavailable for accepted returned goods' using errcode='23514';
    end if;
    select coalesce(sum(rl.returned_quantity),0) into v_reserved
    from public.sales_return_lines rl
    join public.sales_returns rh on rh.id=rl.sales_return_id
    where rl.sales_invoice_allocation_id=(v_line->>'allocation_id')::uuid
      and rh.status in ('draft','posted');
    if v_reserved+v_qty>v_alloc.allocated_quantity then
      raise exception 'Sales return exceeds invoiced quantity available for this line (available %, requested %)',
        v_alloc.allocated_quantity-v_reserved,v_qty using errcode='23514';
    end if;

    v_unit_price:=round(v_alloc.line_total/nullif(v_alloc.invoice_line_quantity,0),6);
    v_line_total:=round(v_qty*v_unit_price,2);
    insert into public.sales_return_lines(
      sales_return_id,sales_invoice_allocation_id,delivery_line_id,product_id,variant_id,
      returned_quantity,accepted_quantity,rejected_quantity,unit_price,unit_cost,line_total,notes
    ) values (
      v_id,(v_line->>'allocation_id')::uuid,v_alloc.delivery_line_id,v_alloc.product_id,v_alloc.variant_id,
      v_qty,v_accepted,v_rejected,v_unit_price,coalesce(v_alloc.unit_cost,0),v_line_total,v_line->>'notes'
    );
  end loop;

  update public.sales_returns set total_amount=(
    select coalesce(sum(line_total),0) from public.sales_return_lines where sales_return_id=v_id
  ) where id=v_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_invoice.organization_id,v_invoice.branch_id,auth.uid(),'sales_return.created','sales_returns',v_id,
    jsonb_build_object('invoice_document_id',p_invoice_document_id,'return_number',p_return_number));
  return v_id;
end
$function$;

create or replace function private.create_purchase_return_draft_impl(
  p_invoice_document_id uuid,
  p_return_number text,
  p_return_date date,
  p_warehouse_id uuid,
  p_lines jsonb,
  p_reason text,
  p_notes text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.purchase_invoices%rowtype;
  v_id uuid;
  v_line jsonb;
  v_alloc record;
  v_qty numeric;
  v_reserved numeric;
  v_unit_price numeric;
  v_line_total numeric;
  v_base_quantity numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_invoice from public.documents
  where id=p_invoice_document_id and document_type='purchase_invoice' and status='posted' for share;
  if not found then raise exception 'Posted supplier invoice not found' using errcode='P0002'; end if;
  if not private.has_permission('purchases.manage',v_invoice.branch_id)
     or not private.has_permission('inventory.move',v_invoice.branch_id) then
    raise exception 'Purchasing and inventory permissions are required to create a return' using errcode='42501';
  end if;
  select * into v_meta from public.purchase_invoices where document_id=p_invoice_document_id;
  if not found then raise exception 'Supplier invoice metadata is missing' using errcode='23514'; end if;
  if v_invoice.party_id is null then raise exception 'Purchase return requires an identified supplier on the original invoice' using errcode='23514'; end if;
  if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_invoice.branch_id and is_active) then
    raise exception 'Return warehouse must be active in the invoice branch' using errcode='22023';
  end if;
  if v_meta.purchase_order_id is null and p_warehouse_id is distinct from v_meta.warehouse_id then
    raise exception 'Direct purchase return must use the original invoice receiving warehouse' using errcode='22023';
  end if;
  if nullif(trim(p_return_number),'') is null or jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then
    raise exception 'Return number and lines are required' using errcode='22023';
  end if;

  insert into public.purchase_returns(
    organization_id,branch_id,return_number,purchase_invoice_document_id,party_id,
    warehouse_id,return_date,currency_code,exchange_rate,reason,notes,created_by
  ) values (
    v_invoice.organization_id,v_invoice.branch_id,upper(trim(p_return_number)),p_invoice_document_id,
    v_invoice.party_id,p_warehouse_id,coalesce(p_return_date,current_date),v_invoice.currency_code,
    v_invoice.exchange_rate,p_reason,p_notes,auth.uid()
  ) returning id into v_id;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    if v_meta.purchase_order_id is null then
      select a.quantity as allocated_quantity,a.receipt_line_id,il.product_id,il.variant_id,
        coalesce(a.unit_code,p.base_unit) as unit_code,coalesce(a.conversion_to_base,1) as conversion_to_base,
        a.unit_cost,il.quantity as invoice_line_quantity,il.line_total
      into v_alloc
      from public.purchase_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      join public.products p on p.id=il.product_id
      where a.id=(v_line->>'allocation_id')::uuid and il.document_id=p_invoice_document_id
      for update of a;
      if not found or v_alloc.receipt_line_id is not null or v_alloc.unit_cost is null then
        raise exception 'Return line does not belong to this posted direct invoice or has no saved unit cost' using errcode='22023';
      end if;
    else
      select a.quantity as allocated_quantity,rl.id as receipt_line_id,rl.product_id,rl.variant_id,
        rl.unit_code,rl.conversion_to_base,rl.unit_cost,il.quantity as invoice_line_quantity,il.line_total
      into v_alloc
      from public.purchase_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      join public.purchase_receipt_lines rl on rl.id=a.receipt_line_id
      join public.purchase_receipts prh on prh.id=rl.receipt_id
      join public.document_lines ol on ol.id=rl.purchase_order_line_id
        and ol.product_id=il.product_id and ol.variant_id is not distinct from il.variant_id
      where a.id=(v_line->>'allocation_id')::uuid and il.document_id=p_invoice_document_id
        and prh.status='posted' and prh.purchase_order_id=v_meta.purchase_order_id
        and prh.warehouse_id=p_warehouse_id
      for update of a,rl;
      if not found then raise exception 'Return line does not belong to this posted supplier invoice or selected warehouse' using errcode='22023'; end if;
    end if;

    v_qty:=coalesce((v_line->>'returned_quantity')::numeric,0);
    if v_qty<=0 then raise exception 'Purchase return quantity must be positive' using errcode='23514'; end if;
    select coalesce(sum(rl.returned_quantity),0) into v_reserved
    from public.purchase_return_lines rl
    join public.purchase_returns rh on rh.id=rl.purchase_return_id
    where rl.purchase_invoice_allocation_id=(v_line->>'allocation_id')::uuid
      and rh.status in ('draft','posted');
    if v_reserved+v_qty>v_alloc.allocated_quantity then
      raise exception 'Purchase return exceeds invoiced accepted quantity (available %, requested %)',
        v_alloc.allocated_quantity-v_reserved,v_qty using errcode='23514';
    end if;

    v_unit_price:=round(v_alloc.line_total/nullif(v_alloc.invoice_line_quantity,0),6);
    v_line_total:=round(v_qty*v_unit_price,2);
    v_base_quantity:=v_qty*v_alloc.conversion_to_base;
    insert into public.purchase_return_lines(
      purchase_return_id,purchase_invoice_allocation_id,receipt_line_id,product_id,variant_id,
      returned_quantity,base_quantity,unit_code,conversion_to_base,unit_price,unit_cost,line_total,notes
    ) values (
      v_id,(v_line->>'allocation_id')::uuid,v_alloc.receipt_line_id,v_alloc.product_id,v_alloc.variant_id,
      v_qty,v_base_quantity,v_alloc.unit_code,v_alloc.conversion_to_base,v_unit_price,v_alloc.unit_cost,
      v_line_total,v_line->>'notes'
    );
  end loop;

  update public.purchase_returns set total_amount=(
    select coalesce(sum(line_total),0) from public.purchase_return_lines where purchase_return_id=v_id
  ) where id=v_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_invoice.organization_id,v_invoice.branch_id,auth.uid(),'purchase_return.created','purchase_returns',v_id,
    jsonb_build_object('invoice_document_id',p_invoice_document_id,'return_number',p_return_number));
  return v_id;
end
$function$;


create or replace view public.sales_returnable_allocations
with (security_invoker=true)
as
select
  a.id as allocation_id,
  inv.id as invoice_document_id,
  inv.document_number as invoice_number,
  inv.document_date as invoice_date,
  inv.party_id,
  p.party_code,
  p.name_ar as party_name_ar,
  p.name_en as party_name_en,
  il.product_id,
  il.variant_id,
  pr.sku,
  pr.name_ar as product_name_ar,
  pr.name_en as product_name_en,
  v.size_code,
  v.color_code,
  dl.id as delivery_line_id,
  coalesce(sd.warehouse_id,si.warehouse_id) as original_warehouse_id,
  a.quantity as allocated_quantity,
  coalesce(sum(srl.returned_quantity) filter (where sr.id is not null),0) as returned_quantity,
  a.quantity-coalesce(sum(srl.returned_quantity) filter (where sr.id is not null),0) as available_quantity,
  round(il.line_total/nullif(il.quantity,0),6) as unit_price,
  coalesce(a.unit_cost,c.unit_cost) as unit_cost
from public.sales_invoice_allocations a
join public.document_lines il on il.id=a.invoice_line_id
join public.documents inv on inv.id=il.document_id
  and inv.document_type='sales_invoice' and inv.status='posted'
join public.sales_invoices si on si.document_id=inv.id
left join public.sales_delivery_lines dl on dl.id=a.delivery_line_id
left join public.sales_deliveries sd on sd.id=dl.delivery_id
  and sd.status='posted' and sd.sales_order_id=si.sales_order_id
left join public.document_lines ol on ol.id=dl.sales_order_line_id
  and ol.product_id=il.product_id and ol.variant_id is not distinct from il.variant_id
left join public.sales_delivery_costs c on c.sales_delivery_line_id=dl.id
join public.products pr on pr.id=il.product_id
left join public.parties p on p.id=inv.party_id
left join public.product_variants v on v.id=il.variant_id
left join public.sales_return_lines srl on srl.sales_invoice_allocation_id=a.id
left join public.sales_returns sr on sr.id=srl.sales_return_id and sr.status in ('draft','posted')
where
  (si.sales_order_id is null and a.delivery_line_id is null)
  or (si.sales_order_id is not null and sd.id is not null and ol.id is not null)
group by
  a.id,inv.id,inv.document_number,inv.document_date,inv.party_id,
  p.party_code,p.name_ar,p.name_en,il.product_id,il.variant_id,
  pr.sku,pr.name_ar,pr.name_en,v.size_code,v.color_code,
  dl.id,sd.warehouse_id,si.warehouse_id,a.quantity,il.line_total,il.quantity,
  a.unit_cost,c.unit_cost;

create or replace view public.purchase_returnable_allocations
with (security_invoker=true)
as
select
  a.id as allocation_id,
  inv.id as invoice_document_id,
  inv.document_number as invoice_number,
  inv.document_date as invoice_date,
  inv.party_id,
  p.party_code,
  p.name_ar as party_name_ar,
  p.name_en as party_name_en,
  rl.id as receipt_line_id,
  coalesce(prh.warehouse_id,pi.warehouse_id) as warehouse_id,
  il.product_id,
  il.variant_id,
  pr.sku,
  pr.name_ar as product_name_ar,
  pr.name_en as product_name_en,
  v.size_code,
  v.color_code,
  coalesce(rl.unit_code,a.unit_code,pr.base_unit) as unit_code,
  coalesce(rl.conversion_to_base,a.conversion_to_base,1)::numeric(20,8) as conversion_to_base,
  coalesce(rl.unit_cost,a.unit_cost)::numeric(20,4) as unit_cost,
  a.quantity as allocated_quantity,
  coalesce(sum(prl.returned_quantity) filter (where phr.id is not null),0) as returned_quantity,
  a.quantity-coalesce(sum(prl.returned_quantity) filter (where phr.id is not null),0) as available_quantity,
  round(il.line_total/nullif(il.quantity,0),6) as unit_price
from public.purchase_invoice_allocations a
join public.document_lines il on il.id=a.invoice_line_id
join public.documents inv on inv.id=il.document_id
  and inv.document_type='purchase_invoice' and inv.status='posted'
join public.purchase_invoices pi on pi.document_id=inv.id
left join public.purchase_receipt_lines rl on rl.id=a.receipt_line_id
left join public.purchase_receipts prh on prh.id=rl.receipt_id and prh.status='posted'
left join public.document_lines ol on ol.id=rl.purchase_order_line_id
  and ol.product_id=il.product_id and ol.variant_id is not distinct from il.variant_id
join public.products pr on pr.id=il.product_id
left join public.parties p on p.id=inv.party_id
left join public.product_variants v on v.id=il.variant_id
left join public.purchase_return_lines prl on prl.purchase_invoice_allocation_id=a.id
left join public.purchase_returns phr on phr.id=prl.purchase_return_id and phr.status in ('draft','posted')
where
  (pi.purchase_order_id is null and a.receipt_line_id is null)
  or (pi.purchase_order_id is not null and prh.id is not null
      and prh.purchase_order_id=pi.purchase_order_id and ol.id is not null)
group by
  a.id,inv.id,inv.document_number,inv.document_date,inv.party_id,
  p.party_code,p.name_ar,p.name_en,rl.id,prh.warehouse_id,pi.warehouse_id,
  il.product_id,il.variant_id,pr.sku,pr.name_ar,pr.name_en,v.size_code,v.color_code,
  rl.unit_code,a.unit_code,pr.base_unit,rl.conversion_to_base,a.conversion_to_base,
  rl.unit_cost,a.unit_cost,a.quantity,il.line_total,il.quantity;

revoke all on function private.create_sales_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb) from public, anon;
grant execute on function private.create_sales_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb) to authenticated, service_role;
revoke all on function private.create_purchase_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb) from public, anon;
grant execute on function private.create_purchase_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb) to authenticated, service_role;
revoke all on function private.post_sales_invoice_impl(uuid) from public, anon;
grant execute on function private.post_sales_invoice_impl(uuid) to authenticated, service_role;
revoke all on function private.post_purchase_invoice_impl(uuid) from public, anon;
grant execute on function private.post_purchase_invoice_impl(uuid) to authenticated, service_role;
revoke all on function private.create_sales_return_draft_impl(uuid,text,date,uuid,jsonb,text,text) from public, anon;
grant execute on function private.create_sales_return_draft_impl(uuid,text,date,uuid,jsonb,text,text) to authenticated, service_role;
revoke all on function private.create_purchase_return_draft_impl(uuid,text,date,uuid,jsonb,text,text) from public, anon;
grant execute on function private.create_purchase_return_draft_impl(uuid,text,date,uuid,jsonb,text,text) to authenticated, service_role;
