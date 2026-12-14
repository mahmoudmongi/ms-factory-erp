-- Itemized purchase freight: each freight/handling charge (shipping, gratuities,
-- ...) is recorded as its own described line on the invoice. The lines total
-- must equal documents.freight_amount, which the posting flow already
-- capitalizes into inventory cost against Freight Payable (2240). Posting
-- logic is unchanged.
create table if not exists public.purchase_invoice_freight_lines (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete restrict,
  description text not null,
  amount numeric not null,
  currency_code char(3) not null,
  exchange_rate numeric not null,
  sort_order integer not null default 0,
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint purchase_invoice_freight_lines_amount_non_negative check (amount >= 0),
  constraint purchase_invoice_freight_lines_rate_positive check (exchange_rate > 0),
  constraint purchase_invoice_freight_lines_description_ok check (char_length(btrim(description)) between 1 and 200)
);
create index if not exists purchase_invoice_freight_lines_document_idx
  on public.purchase_invoice_freight_lines(document_id, sort_order);

alter table public.purchase_invoice_freight_lines enable row level security;
drop policy if exists purchase_invoice_freight_lines_select on public.purchase_invoice_freight_lines;
create policy purchase_invoice_freight_lines_select on public.purchase_invoice_freight_lines for select to authenticated using(
 exists(select 1 from public.documents d where d.id=purchase_invoice_freight_lines.document_id and
 (private.has_permission('purchases.view',d.branch_id) or private.has_permission('purchases.create',d.branch_id) or private.has_permission('purchases.post',d.branch_id)))
);
revoke all privileges on table public.purchase_invoice_freight_lines from public,anon,authenticated;
grant select on table public.purchase_invoice_freight_lines to authenticated;

-- ---------------------------------------------------------------------------
-- One-step purchase invoice: additionally accept + store itemized freight
-- lines. Body copied from 20261214142000 with the freight-lines terms added.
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
  p_freight_amount numeric default 0,
  p_freight_lines jsonb default '[]'::jsonb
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
  v_freight_line jsonb;
  v_freight_lines_total numeric := 0;
  v_freight_idx integer := 0;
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
  if jsonb_typeof(coalesce(p_freight_lines,'[]'::jsonb)) <> 'array' then
    raise exception 'Purchase freight lines must be a JSON array' using errcode='22023';
  end if;
  for v_freight_line in select value from jsonb_array_elements(coalesce(p_freight_lines,'[]'::jsonb)) loop
    if nullif(trim(coalesce(v_freight_line->>'description','')),'') is null
       or length(trim(v_freight_line->>'description')) > 200
       or round(coalesce((v_freight_line->>'amount')::numeric,0),2) < 0 then
      raise exception 'Purchase freight line description or amount is invalid' using errcode='22023';
    end if;
    v_freight_lines_total := v_freight_lines_total + round(coalesce((v_freight_line->>'amount')::numeric,0),2);
  end loop;
  if abs(v_freight_lines_total - v_freight) > 0.005 then
    raise exception 'Purchase freight lines total must equal the freight amount' using errcode='22023';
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
    party_id,currency_code,exchange_rate,status,notes,created_by,header_discount_amount,freight_amount
  ) values (
    p_organization_id,p_branch_id,'purchase_invoice',upper(trim(p_invoice_number)),p_invoice_date,
    p_party_id,upper(p_currency_code),p_exchange_rate,'draft',
    case when v_auto_stock then 'Direct purchase invoice' else 'Direct purchase invoice (draft, no stock effect)' end,
    auth.uid(),v_header_discount,v_freight
  ) returning id into v_invoice_id;

  insert into public.purchase_invoices(document_id,purchase_order_id,warehouse_id)
  values(v_invoice_id,null,p_warehouse_id);

  for v_freight_line in select value from jsonb_array_elements(coalesce(p_freight_lines,'[]'::jsonb)) loop
    v_freight_idx := v_freight_idx + 1;
    insert into public.purchase_invoice_freight_lines(document_id,description,amount,currency_code,exchange_rate,sort_order,created_by)
    values(v_invoice_id,trim(v_freight_line->>'description'),round(coalesce((v_freight_line->>'amount')::numeric,0),2),upper(p_currency_code),p_exchange_rate,v_freight_idx,auth.uid());
  end loop;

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
    update public.purchase_invoice_allocations a
    set unit_cost = round(a.unit_cost * ((v_total - v_header_discount) / v_total), 6)
    from public.document_lines il
    where il.id = a.invoice_line_id and il.document_id = v_invoice_id
      and a.unit_cost is not null;
  end if;
  if v_freight > 0 then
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
  p_freight_amount numeric default 0,
  p_freight_lines jsonb default '[]'::jsonb
) returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.create_purchase_invoice_one_step_impl($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13); $function$;

revoke all on function private.create_purchase_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric,numeric,jsonb) from public,anon;
grant execute on function private.create_purchase_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric,numeric,jsonb) to authenticated,service_role;
revoke all on function public.create_purchase_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric,numeric,jsonb) from public,anon;
grant execute on function public.create_purchase_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric,numeric,jsonb) to authenticated;

-- Superseded wrappers: positional calls with 11/12 args would be ambiguous
-- against the 13-arg wrapper (trailing defaults). Named-notation callers
-- (the UI) are unaffected; the defaults keep them source-compatible.
drop function if exists public.create_purchase_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric);
drop function if exists public.create_purchase_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric,numeric);
