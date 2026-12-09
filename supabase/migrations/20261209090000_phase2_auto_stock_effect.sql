-- Phase 2: one-step trade invoices support "record as delivery/receipt immediately".
--
-- Product decision (2026-12-09):
--   * p_auto_stock_effect = true  (default, checkbox ON):
--       create the invoice, move stock and post the accounting journal immediately
--       in the same database transaction (previous behaviour, kept intact).
--   * p_auto_stock_effect = false (checkbox OFF):
--       create a real DRAFT invoice only. No stock movement, no journal, no balance
--       effect. The user can post it later from the invoice register.
--
-- The 9-argument signatures are dropped first because adding a parameter would
-- otherwise create an ambiguous overload for existing callers.

begin;

drop function if exists public.create_sales_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb);
drop function if exists private.create_sales_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb);
drop function if exists public.create_purchase_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb);
drop function if exists private.create_purchase_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb);

-- ---------------------------------------------------------------------------
-- Sales: direct one-step invoice (draft-only when p_auto_stock_effect = false)
-- ---------------------------------------------------------------------------
create or replace function private.create_sales_invoice_one_step_impl(
  p_organization_id uuid,
  p_branch_id uuid,
  p_party_id uuid,
  p_warehouse_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_currency_code text,
  p_exchange_rate numeric,
  p_lines jsonb,
  p_auto_stock_effect boolean default true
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
  v_unit_code text;
  v_conversion numeric;
  v_price numeric;
  v_discount numeric;
  v_line_total numeric;
  v_total numeric := 0;
  v_auto_stock boolean := coalesce(p_auto_stock_effect,true);
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not exists (
    select 1 from public.branches b
    where b.id=p_branch_id and b.organization_id=p_organization_id
  ) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
  if not private.has_permission('sales.create',p_branch_id) then
    raise exception 'Sales create permission is required' using errcode='42501';
  end if;
  if v_auto_stock and (
       not private.has_permission('sales.post',p_branch_id)
       or not private.has_permission('inventory.move',p_branch_id)
       or not private.has_permission('accounting.journal.post',p_branch_id)
     ) then
    raise exception 'Sales post, inventory movement and journal posting permissions are required when stock effect is enabled' using errcode='42501';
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
    p_party_id,upper(p_currency_code),p_exchange_rate,'draft',
    case when v_auto_stock then 'Direct sales invoice' else 'Direct sales invoice (draft, no stock effect)' end,
    auth.uid()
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
    v_unit_code := coalesce(nullif(trim(v_line->>'unit_code'),''),v_product.base_unit);
    v_conversion := coalesce(nullif(v_line->>'conversion_to_base','')::numeric,1);
    if v_conversion <= 0 or v_unit_code is null then
      raise exception 'Sales invoice unit conversion is invalid' using errcode='22023';
    end if;
    if v_unit_code = v_product.base_unit then
      if v_conversion <> 1 then raise exception 'Base unit conversion must equal one' using errcode='22023'; end if;
    elsif not exists (
      select 1 from public.product_units pu
      where pu.product_id=v_product.id and pu.unit_code=v_unit_code
        and pu.is_sales_unit and pu.conversion_to_base=v_conversion
    ) then raise exception 'Selected unit is not configured as a sales unit for this product' using errcode='22023';
    end if;

    if nullif(v_line->>'variant_id','') is not null and not exists (
      select 1 from public.product_variants pv
      where pv.id=(v_line->>'variant_id')::uuid and pv.product_id=v_product.id
    ) then raise exception 'Sales invoice variant does not belong to its product' using errcode='22023'; end if;

    v_line_total := round(v_quantity*v_price-v_discount,2);
    v_total := v_total+v_line_total;
    insert into public.document_lines(
      document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base
    ) values (
      v_invoice_id,v_product.id,nullif(v_line->>'variant_id','')::uuid,
      v_quantity,v_price,v_discount,v_line_total,v_unit_code,v_conversion
    ) returning id into v_line_id;

    insert into public.sales_invoice_allocations(invoice_line_id,delivery_line_id,quantity)
    values(v_line_id,null,v_quantity);
  end loop;

  if v_total <= 0 then raise exception 'Sales invoice total must be positive' using errcode='23514'; end if;
  if v_auto_stock then
    perform private.post_sales_invoice_impl(v_invoice_id);
  end if;
  return v_invoice_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Purchase: direct one-step supplier invoice (draft-only when OFF)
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
  p_auto_stock_effect boolean default true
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
    p_party_id,upper(p_currency_code),p_exchange_rate,'draft',
    case when v_auto_stock then 'Direct purchase invoice' else 'Direct purchase invoice (draft, no stock effect)' end,
    auth.uid()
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
  if v_auto_stock then
    perform private.post_purchase_invoice_impl(v_invoice_id);
  end if;
  return v_invoice_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Public wrappers
-- ---------------------------------------------------------------------------
create or replace function public.create_sales_invoice_one_step(
  p_organization_id uuid,p_branch_id uuid,p_party_id uuid,p_warehouse_id uuid,
  p_invoice_number text,p_invoice_date date,p_currency_code text,p_exchange_rate numeric,p_lines jsonb,
  p_auto_stock_effect boolean default true
) returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.create_sales_invoice_one_step_impl($1,$2,$3,$4,$5,$6,$7,$8,$9,$10); $function$;

create or replace function public.create_purchase_invoice_one_step(
  p_organization_id uuid,p_branch_id uuid,p_party_id uuid,p_warehouse_id uuid,
  p_invoice_number text,p_invoice_date date,p_currency_code text,p_exchange_rate numeric,p_lines jsonb,
  p_auto_stock_effect boolean default true
) returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.create_purchase_invoice_one_step_impl($1,$2,$3,$4,$5,$6,$7,$8,$9,$10); $function$;

revoke all on function private.create_sales_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean) from public,anon;
revoke all on function private.create_purchase_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean) from public,anon;
grant execute on function private.create_sales_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean) to authenticated,service_role;
grant execute on function private.create_purchase_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean) to authenticated,service_role;

revoke all on function public.create_sales_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean) from public,anon;
revoke all on function public.create_purchase_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean) from public,anon;
grant execute on function public.create_sales_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean) to authenticated,service_role;
grant execute on function public.create_purchase_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean) to authenticated,service_role;

commit;
