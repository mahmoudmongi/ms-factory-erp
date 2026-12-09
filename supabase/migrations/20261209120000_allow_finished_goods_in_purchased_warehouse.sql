-- Allow a finished_good item that is BOUGHT ready-made (instead of manufactured
-- in-house) to be received into the purchased-goods warehouse (PUR).
-- The same catalog item can be both manufactured (FG warehouse) and purchased
-- ready-made (PUR warehouse); the warehouse records the source, while product
-- kind still drives inventory accounting (1320 FG / 1330 purchased).
-- RAW still receives only raw_material; PUR receives purchased_good and
-- bought-ready finished_good; FG receives finished_good. An invoice whose
-- lines share no single eligible warehouse type stays blocked (split needed),
-- while a finished_good + purchased_good invoice can now post into PUR.
-- Applied at both enforcement points: the purchase warehouse-type guard
-- trigger and private.update_draft_invoice_line (shared by purchase/sales).

create or replace function private.enforce_purchase_invoice_warehouse_type()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice_id uuid;
  v_warehouse_id uuid;
  v_document_type text;
  v_warehouse_type text;
begin
  if tg_table_name = 'purchase_invoices' then
    if tg_op = 'UPDATE' and new.warehouse_id is not distinct from old.warehouse_id then
      return new;
    end if;
    v_invoice_id := new.document_id;
    v_warehouse_id := new.warehouse_id;
  elsif tg_table_name = 'stock_movements' then
    if new.movement_type <> 'purchase_invoice' or new.source_document_id is null then
      return new;
    end if;
    v_invoice_id := new.source_document_id;
    v_warehouse_id := new.warehouse_id;
  else
    return new;
  end if;

  select d.document_type
    into v_document_type
  from public.documents d
  join public.purchase_invoices pi on pi.document_id = d.id
  where d.id = v_invoice_id;

  if v_document_type is distinct from 'purchase_invoice' or v_warehouse_id is null then
    return new;
  end if;

  select w.warehouse_type into v_warehouse_type
  from public.warehouses w
  where w.id = v_warehouse_id and w.is_active;

  if not found then
    raise exception 'Purchase invoice requires an active warehouse'
      using errcode = '23514';
  end if;

  if exists (
    select 1
    from public.document_lines dl
    join public.products p on p.id = dl.product_id
    where dl.document_id = v_invoice_id
      and not case
        when p.product_kind = 'raw_material' then v_warehouse_type = 'raw_materials'
        when p.product_kind = 'purchased_good' then v_warehouse_type = 'purchased_goods'
        when p.product_kind = 'finished_good' then v_warehouse_type in ('finished_goods', 'purchased_goods')
        else false
      end
  ) then
    raise exception 'Purchase invoice warehouse type does not match its product kinds; use RAW for raw materials, PUR for purchased goods including bought-ready finished goods, and FG for manufactured finished goods. Split mixed invoices before posting.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

revoke all on function private.enforce_purchase_invoice_warehouse_type() from public, anon, authenticated;

create or replace function private.update_draft_invoice_line(
  p_invoice_id uuid,p_line_id uuid,p_product_id uuid,p_variant_id uuid,
  p_quantity numeric,p_unit_price numeric,p_discount_amount numeric,
  p_unit_code text,p_conversion_to_base numeric,p_received_quantity numeric,
  p_accepted_quantity numeric,p_rejected_quantity numeric
) returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documents%rowtype; v_product public.products%rowtype; v_line public.document_lines%rowtype;
  v_warehouse_type text; v_has_variants boolean; v_unit_allowed boolean;
  v_line_total numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_doc from public.documents where id=p_invoice_id for update;
  if not found or v_doc.document_type not in ('purchase_invoice','sales_invoice') then raise exception 'Invoice not found'; end if;
  if v_doc.status<>'draft' then raise exception 'Only draft invoices can be edited'; end if;
  if v_doc.document_type='purchase_invoice' and not private.has_permission('purchases.create',v_doc.branch_id) then raise exception 'Missing purchases.create permission'; end if;
  if v_doc.document_type='sales_invoice' and not private.has_permission('sales.create',v_doc.branch_id) then raise exception 'Missing sales.create permission'; end if;
  select * into v_line from public.document_lines where id=p_line_id and document_id=p_invoice_id for update;
  if not found then raise exception 'Invoice line not found'; end if;
  if p_quantity is null or p_quantity<=0 or p_unit_price is null or p_unit_price<0 or p_discount_amount is null or p_discount_amount<0 or p_discount_amount>p_quantity*p_unit_price or nullif(btrim(p_unit_code),'') is null or p_conversion_to_base is null or p_conversion_to_base<=0 then raise exception 'Invalid invoice line values'; end if;
  select * into v_product from public.products where id=p_product_id and organization_id=v_doc.organization_id and is_active=true;
  if not found then raise exception 'Selected item is inactive or outside this organization'; end if;
  if p_variant_id is not null and not exists(select 1 from public.product_variants where id=p_variant_id and product_id=p_product_id) then raise exception 'Selected variant does not belong to the selected item'; end if;
  select exists(select 1 from public.product_variants where product_id=p_product_id) into v_has_variants;
  if v_has_variants and p_variant_id is null then raise exception 'Select a size/color variant for this item'; end if;
  if p_unit_code=v_product.base_unit then if p_conversion_to_base<>1 then raise exception 'Base unit conversion must equal 1'; end if;
  else select exists(select 1 from public.product_units pu where pu.product_id=p_product_id and pu.unit_code=p_unit_code and pu.conversion_to_base=p_conversion_to_base and case when v_doc.document_type='purchase_invoice' then pu.is_purchase_unit else pu.is_sales_unit end) into v_unit_allowed; if not v_unit_allowed then raise exception 'Unit is not configured for this item and invoice type'; end if; end if;
  if v_doc.document_type='purchase_invoice' then select w.warehouse_type into v_warehouse_type from public.purchase_invoices pi join public.warehouses w on w.id=pi.warehouse_id where pi.document_id=p_invoice_id;
  else select w.warehouse_type into v_warehouse_type from public.sales_invoices si join public.warehouses w on w.id=si.warehouse_id where si.document_id=p_invoice_id; end if;
  if v_warehouse_type is not null and not (
    (v_product.product_kind='raw_material' and v_warehouse_type='raw_materials') or
    (v_product.product_kind='purchased_good' and v_warehouse_type='purchased_goods') or
    (v_product.product_kind='finished_good' and v_warehouse_type in ('finished_goods','purchased_goods'))
  ) then raise exception 'Selected item kind does not match the invoice warehouse type'; end if;
  if v_doc.document_type='purchase_invoice' and (p_received_quantity is null or p_accepted_quantity is null or p_rejected_quantity is null or p_received_quantity<=0 or p_accepted_quantity<0 or p_rejected_quantity<0 or abs(p_accepted_quantity+p_rejected_quantity-p_received_quantity)>0.000001 or p_quantity<>p_received_quantity or p_discount_amount>p_accepted_quantity*p_unit_price or (p_accepted_quantity=0 and p_discount_amount<>0) or (p_accepted_quantity>0 and p_accepted_quantity*p_unit_price-p_discount_amount<=0)) then raise exception 'Received quantity must equal invoice quantity and accepted plus rejected; accepted value must be positive'; end if;
  if v_doc.document_type='purchase_invoice' and exists(select 1 from public.purchase_invoice_allocations a where a.invoice_line_id=p_line_id and a.receipt_line_id is not null)
     and (p_product_id is distinct from v_line.product_id or p_variant_id is distinct from v_line.variant_id or p_quantity is distinct from coalesce(v_line.received_quantity,v_line.quantity) or p_accepted_quantity is distinct from v_line.accepted_quantity or p_rejected_quantity is distinct from v_line.rejected_quantity or p_unit_code is distinct from coalesce(v_line.unit_code,v_product.base_unit) or p_conversion_to_base is distinct from v_line.conversion_to_base) then raise exception 'This line is linked to a goods receipt; edit the source receipt/order instead'; end if;
  if v_doc.document_type='sales_invoice' and exists(select 1 from public.sales_invoice_allocations a where a.invoice_line_id=p_line_id and a.delivery_line_id is not null)
     and (p_product_id is distinct from v_line.product_id or p_variant_id is distinct from v_line.variant_id or p_quantity is distinct from v_line.quantity or p_unit_code is distinct from coalesce(v_line.unit_code,v_product.base_unit) or p_conversion_to_base is distinct from v_line.conversion_to_base) then raise exception 'This line is linked to a delivery; edit the source delivery/order instead'; end if;

  v_line_total:=case when v_doc.document_type='purchase_invoice' then round(p_accepted_quantity*p_unit_price-p_discount_amount,2) else round(p_quantity*p_unit_price-p_discount_amount,2) end;
  update public.document_lines set product_id=p_product_id,variant_id=p_variant_id,
    quantity=case when v_doc.document_type='purchase_invoice' and p_accepted_quantity>0 then p_accepted_quantity when v_doc.document_type='purchase_invoice' then p_received_quantity else p_quantity end,
    unit_price=p_unit_price,discount_amount=p_discount_amount,line_total=v_line_total,
    unit_code=p_unit_code,conversion_to_base=p_conversion_to_base,
    received_quantity=case when v_doc.document_type='purchase_invoice' then p_received_quantity else received_quantity end,
    accepted_quantity=case when v_doc.document_type='purchase_invoice' then p_accepted_quantity else accepted_quantity end,
    rejected_quantity=case when v_doc.document_type='purchase_invoice' then p_rejected_quantity else rejected_quantity end
  where id=p_line_id and document_id=p_invoice_id;

  if v_doc.document_type='purchase_invoice' and not exists(select 1 from public.purchase_invoice_allocations a where a.invoice_line_id=p_line_id and a.receipt_line_id is not null) then
    delete from public.purchase_invoice_allocations where invoice_line_id=p_line_id and receipt_line_id is null;
    if p_accepted_quantity>0 then
      insert into public.purchase_invoice_allocations(invoice_line_id,receipt_line_id,quantity,unit_cost,unit_code,conversion_to_base)
      values(p_line_id,null,p_accepted_quantity,round((v_line_total/(p_accepted_quantity*p_conversion_to_base))*v_doc.exchange_rate,6),p_unit_code,p_conversion_to_base);
    end if;
  end if;
end; $$;
