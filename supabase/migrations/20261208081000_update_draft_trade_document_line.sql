-- Allow safe product mapping and line-detail edits on draft purchase/sales orders.
-- These edits do not post inventory movements or accounting journals.

create or replace function private.update_draft_trade_document_line(
  p_document_id uuid,
  p_line_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_quantity numeric,
  p_unit_price numeric,
  p_discount_amount numeric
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
  v_has_variants boolean;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select * into v_doc
  from public.documents
  where id = p_document_id
  for update;

  if not found or v_doc.document_type not in ('sales_order','purchase_order') then
    raise exception 'Trade order not found';
  end if;
  if v_doc.status <> 'draft' then
    raise exception 'Only draft trade orders can be edited';
  end if;
  if v_doc.document_type = 'purchase_order'
     and not private.has_permission('purchases.create', v_doc.branch_id) then
    raise exception 'Missing purchases.create permission';
  end if;
  if v_doc.document_type = 'sales_order'
     and not private.has_permission('sales.create', v_doc.branch_id) then
    raise exception 'Missing sales.create permission';
  end if;

  select * into v_line
  from public.document_lines
  where id = p_line_id and document_id = p_document_id
  for update;
  if not found then
    raise exception 'Trade order line not found';
  end if;

  if p_quantity is null or p_quantity <= 0
     or p_unit_price is null or p_unit_price < 0
     or p_discount_amount is null or p_discount_amount < 0
     or p_discount_amount > p_quantity * p_unit_price then
    raise exception 'Invalid trade order line values';
  end if;

  select * into v_product
  from public.products
  where id = p_product_id
    and organization_id = v_doc.organization_id
    and is_active = true;
  if not found then
    raise exception 'Selected item is inactive or outside this organization';
  end if;

  if p_variant_id is not null and not exists (
    select 1 from public.product_variants
    where id = p_variant_id and product_id = p_product_id
  ) then
    raise exception 'Selected variant does not belong to the selected item';
  end if;
  select exists(
    select 1 from public.product_variants where product_id = p_product_id
  ) into v_has_variants;
  if v_has_variants and p_variant_id is null then
    raise exception 'Select a size/color variant for this item';
  end if;

  update public.document_lines
  set product_id = p_product_id,
      variant_id = p_variant_id,
      quantity = p_quantity,
      unit_price = p_unit_price,
      discount_amount = p_discount_amount,
      line_total = round(p_quantity * p_unit_price - p_discount_amount, 2)
  where id = p_line_id and document_id = p_document_id;
end;
$$;

revoke all on function private.update_draft_trade_document_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric) from public;
grant execute on function private.update_draft_trade_document_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric) to authenticated;

create or replace function public.update_draft_trade_document_line(
  p_document_id uuid,
  p_line_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_quantity numeric,
  p_unit_price numeric,
  p_discount_amount numeric
)
returns void
language sql
security invoker
set search_path = ''
as $$
  select private.update_draft_trade_document_line(
    p_document_id, p_line_id, p_product_id, p_variant_id,
    p_quantity, p_unit_price, p_discount_amount
  );
$$;

revoke all on function public.update_draft_trade_document_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric) from public, anon;
grant execute on function public.update_draft_trade_document_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric) to authenticated;
