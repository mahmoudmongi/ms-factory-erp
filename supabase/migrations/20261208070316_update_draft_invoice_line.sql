-- Safe, audited product/unit remapping and detail edits for draft invoices.
-- Posted invoices are intentionally immutable here because their stock and
-- journal effects require a dedicated reversal/revaluation workflow.

create or replace function private.update_draft_invoice_line(
  p_invoice_id uuid,
  p_line_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_quantity numeric,
  p_unit_price numeric,
  p_discount_amount numeric,
  p_unit_code text,
  p_conversion_to_base numeric,
  p_received_quantity numeric,
  p_accepted_quantity numeric,
  p_rejected_quantity numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
  v_product public.products%rowtype;
  v_line public.document_lines%rowtype;
  v_warehouse_type text;
  v_expected_warehouse_type text;
  v_has_variants boolean;
  v_unit_allowed boolean;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select * into v_doc
  from public.documents
  where id = p_invoice_id
  for update;

  if not found or v_doc.document_type not in ('purchase_invoice','sales_invoice') then
    raise exception 'Invoice not found';
  end if;
  if v_doc.status <> 'draft' then
    raise exception 'Only draft invoices can be edited';
  end if;
  if v_doc.document_type = 'purchase_invoice'
     and not private.has_permission('purchases.create', v_doc.branch_id) then
    raise exception 'Missing purchases.create permission';
  end if;
  if v_doc.document_type = 'sales_invoice'
     and not private.has_permission('sales.create', v_doc.branch_id) then
    raise exception 'Missing sales.create permission';
  end if;

  select * into v_line
  from public.document_lines
  where id = p_line_id and document_id = p_invoice_id
  for update;
  if not found then raise exception 'Invoice line not found'; end if;

  if p_quantity is null or p_quantity <= 0
     or p_unit_price is null or p_unit_price < 0
     or p_discount_amount is null or p_discount_amount < 0
     or p_discount_amount > p_quantity * p_unit_price
     or nullif(btrim(p_unit_code), '') is null
     or p_conversion_to_base is null or p_conversion_to_base <= 0 then
    raise exception 'Invalid invoice line values';
  end if;

  select * into v_product
  from public.products
  where id = p_product_id
    and organization_id = v_doc.organization_id
    and is_active = true;
  if not found then raise exception 'Selected item is inactive or outside this organization'; end if;

  if p_variant_id is not null and not exists (
    select 1 from public.product_variants
    where id = p_variant_id and product_id = p_product_id
  ) then
    raise exception 'Selected variant does not belong to the selected item';
  end if;
  select exists(select 1 from public.product_variants where product_id=p_product_id)
    into v_has_variants;
  if v_has_variants and p_variant_id is null then
    raise exception 'Select a size/color variant for this item';
  end if;

  if p_unit_code = v_product.base_unit then
    if p_conversion_to_base <> 1 then raise exception 'Base unit conversion must equal 1'; end if;
  else
    select exists (
      select 1 from public.product_units pu
      where pu.product_id=p_product_id
        and pu.unit_code=p_unit_code
        and pu.conversion_to_base=p_conversion_to_base
        and case when v_doc.document_type='purchase_invoice'
          then pu.is_purchase_unit else pu.is_sales_unit end
    ) into v_unit_allowed;
    if not v_unit_allowed then raise exception 'Unit is not configured for this item and invoice type'; end if;
  end if;

  if v_doc.document_type='purchase_invoice' then
    select w.warehouse_type into v_warehouse_type
    from public.purchase_invoices pi
    join public.warehouses w on w.id=pi.warehouse_id
    where pi.document_id=p_invoice_id;
    v_expected_warehouse_type := case v_product.product_kind
      when 'raw_material' then 'raw_materials'
      when 'purchased_good' then 'purchased_goods'
      when 'finished_good' then 'finished_goods'
      else null end;
  else
    select w.warehouse_type into v_warehouse_type
    from public.sales_invoices si
    join public.warehouses w on w.id=si.warehouse_id
    where si.document_id=p_invoice_id;
    v_expected_warehouse_type := case v_product.product_kind
      when 'raw_material' then 'raw_materials'
      when 'purchased_good' then 'purchased_goods'
      when 'finished_good' then 'finished_goods'
      else null end;
  end if;
  if v_warehouse_type is not null and v_expected_warehouse_type is distinct from v_warehouse_type then
    raise exception 'Selected item kind does not match the invoice warehouse type';
  end if;

  -- Receipt/delivery-linked invoice lines cannot be remapped or have quantity
  -- changed independently from their source allocation.
  if v_doc.document_type='purchase_invoice' and exists (
    select 1 from public.purchase_invoice_allocations a where a.invoice_line_id=p_line_id and a.receipt_line_id is not null
  ) and (p_product_id is distinct from v_line.product_id
      or p_variant_id is distinct from v_line.variant_id
      or p_quantity is distinct from coalesce(v_line.received_quantity,v_line.quantity)
      or p_unit_code is distinct from coalesce(v_line.unit_code,v_product.base_unit)
      or p_conversion_to_base is distinct from v_line.conversion_to_base) then
    raise exception 'This line is linked to a goods receipt; edit the source receipt/order instead';
  end if;
  if v_doc.document_type='sales_invoice' and exists (
    select 1 from public.sales_invoice_allocations a where a.invoice_line_id=p_line_id and a.delivery_line_id is not null
  ) and (p_product_id is distinct from v_line.product_id
      or p_variant_id is distinct from v_line.variant_id
      or p_quantity is distinct from v_line.quantity
      or p_unit_code is distinct from coalesce(v_line.unit_code,v_product.base_unit)
      or p_conversion_to_base is distinct from v_line.conversion_to_base) then
    raise exception 'This line is linked to a delivery; edit the source delivery/order instead';
  end if;

  if v_doc.document_type='purchase_invoice' then
    if p_received_quantity is null or p_accepted_quantity is null or p_rejected_quantity is null
       or p_received_quantity <= 0 or p_accepted_quantity < 0 or p_rejected_quantity < 0
       or abs(p_accepted_quantity+p_rejected_quantity-p_received_quantity)>0.000001
       or p_quantity <> p_received_quantity
       or p_discount_amount > p_accepted_quantity*p_unit_price
       or (p_accepted_quantity=0 and p_discount_amount<>0) then
      raise exception 'Received quantity must equal invoice quantity and accepted plus rejected';
    end if;
  end if;

  update public.document_lines
  set product_id=p_product_id,
      variant_id=p_variant_id,
      quantity=p_quantity,
      unit_price=p_unit_price,
      discount_amount=p_discount_amount,
      line_total=case when v_doc.document_type='purchase_invoice' then round(p_accepted_quantity*p_unit_price-p_discount_amount,2) else round(p_quantity*p_unit_price-p_discount_amount,2) end,
      quantity=case when v_doc.document_type='purchase_invoice' and p_accepted_quantity>0 then p_accepted_quantity when v_doc.document_type='purchase_invoice' then p_received_quantity else p_quantity end,
      unit_code=p_unit_code,
      conversion_to_base=p_conversion_to_base,
      received_quantity=case when v_doc.document_type='purchase_invoice' then p_received_quantity else received_quantity end,
      accepted_quantity=case when v_doc.document_type='purchase_invoice' then p_accepted_quantity else accepted_quantity end,
      rejected_quantity=case when v_doc.document_type='purchase_invoice' then p_rejected_quantity else rejected_quantity end
  where id=p_line_id and document_id=p_invoice_id;
end;
$$;

revoke all on function private.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric) from public;
grant execute on function private.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric) to authenticated;

create or replace function public.update_draft_invoice_line(
  p_invoice_id uuid,
  p_line_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_quantity numeric,
  p_unit_price numeric,
  p_discount_amount numeric,
  p_unit_code text,
  p_conversion_to_base numeric,
  p_received_quantity numeric,
  p_accepted_quantity numeric,
  p_rejected_quantity numeric
)
returns void
language sql
security invoker
set search_path = ''
as $$
  select private.update_draft_invoice_line(
    p_invoice_id,p_line_id,p_product_id,p_variant_id,p_quantity,p_unit_price,
    p_discount_amount,p_unit_code,p_conversion_to_base,p_received_quantity,
    p_accepted_quantity,p_rejected_quantity
  );
$$;

revoke all on function public.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric) from public, anon;
grant execute on function public.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric) to authenticated;
