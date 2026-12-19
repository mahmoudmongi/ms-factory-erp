-- Reapply the delivery-based unit/conversion fix after the header-discount return functions.
-- 20261213124000 restores the full sales/purchase return valuation functions;
-- this follow-up keeps the delivery-based invoice line unit fields in the draft RPC.
-- FIX: the delivery-based branch (v_meta.sales_order_id not null) of
-- private.create_sales_return_draft_impl read v_alloc.unit_code and
-- v_alloc.conversion_to_base when inserting the return lines, but its SELECT
-- never loaded those fields, so EVERY return created against a
-- delivery-linked (non-direct) posted invoice failed at runtime with
-- record "v_alloc" has no field "unit_code". The direct-invoice branch loads
-- il.unit_code/il.conversion_to_base from the invoice line; mirror that here
-- so delivery-based returns keep the invoice line's unit/conversion. Body is
-- otherwise byte-identical to 20261213124000 (CREATE OR REPLACE preserves
-- the ACLs granted with the original definition).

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
        il.quantity as invoice_line_quantity,il.line_total,a.unit_cost,il.unit_code,il.conversion_to_base,il.unit_code,il.conversion_to_base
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
        sd.sales_order_id,c.unit_cost,il.unit_code,il.conversion_to_base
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

    v_unit_price:=round(v_alloc.line_total/nullif(v_alloc.invoice_line_quantity,0)
      * case when coalesce((select sum(line_total) from public.document_lines where document_id=p_invoice_document_id),0)>0
        then greatest(coalesce((select sum(line_total) from public.document_lines where document_id=p_invoice_document_id),0)-coalesce(v_invoice.header_discount_amount,0),0)
             /(select sum(line_total) from public.document_lines where document_id=p_invoice_document_id)
        else 1 end,6);
    v_line_total:=round(v_qty*v_unit_price,2);
    insert into public.sales_return_lines(
      sales_return_id,sales_invoice_allocation_id,delivery_line_id,product_id,variant_id,
      returned_quantity,accepted_quantity,rejected_quantity,unit_price,unit_cost,line_total,notes,unit_code,conversion_to_base,base_quantity
    ) values (
      v_id,(v_line->>'allocation_id')::uuid,v_alloc.delivery_line_id,v_alloc.product_id,v_alloc.variant_id,
      v_qty,v_accepted,v_rejected,v_unit_price,coalesce(v_alloc.unit_cost,0),v_line_total,v_line->>'notes',
      v_alloc.unit_code,v_alloc.conversion_to_base,v_accepted*v_alloc.conversion_to_base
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
