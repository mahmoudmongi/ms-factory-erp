-- Preserve the purchase receipt's entered unit on invoices created from accepted receipts.
create or replace function private.create_purchase_invoice_draft_impl(
 p_purchase_order_id uuid,p_invoice_number text,p_invoice_date date,p_allocations jsonb
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_order public.documents%rowtype; v_invoice_id uuid; v_alloc jsonb; v_receipt_line public.purchase_receipt_lines%rowtype;
 v_receipt public.purchase_receipts%rowtype; v_order_line public.document_lines%rowtype;
 v_qty numeric; v_invoiced numeric; v_discount numeric; v_invoice_line_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.documents where id=p_purchase_order_id for update;
 if not found or v_order.document_type<>'purchase_order' then raise exception 'Purchase order not found' using errcode='P0002'; end if;
 if not private.has_permission('purchases.create',v_order.branch_id) then raise exception 'You do not have permission to create supplier invoices' using errcode='42501'; end if;
 if v_order.status not in ('partially_received','received') then raise exception 'Purchase order must have posted receipts before invoicing' using errcode='22023'; end if;
 if nullif(trim(p_invoice_number),'') is null then raise exception 'Supplier invoice number is required' using errcode='22023'; end if;
 if jsonb_typeof(coalesce(p_allocations,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_allocations,'[]'::jsonb))=0 then
  raise exception 'At least one accepted receipt allocation is required' using errcode='22023'; end if;
 insert into public.documents(organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,notes,created_by)
 values(v_order.organization_id,v_order.branch_id,'purchase_invoice',upper(trim(p_invoice_number)),p_invoice_date,
  v_order.party_id,v_order.currency_code,v_order.exchange_rate,'draft','Invoice against purchase order '||v_order.document_number,auth.uid())
 returning id into v_invoice_id;
 insert into public.purchase_invoices(document_id,purchase_order_id) values(v_invoice_id,p_purchase_order_id);
 for v_alloc in select value from jsonb_array_elements(p_allocations) loop
  v_qty:=coalesce((v_alloc->>'quantity')::numeric,0);
  if v_qty<=0 or nullif(v_alloc->>'receipt_line_id','') is null then raise exception 'Supplier invoice allocation is invalid' using errcode='22023'; end if;
  select * into v_receipt_line from public.purchase_receipt_lines where id=(v_alloc->>'receipt_line_id')::uuid;
  if not found then raise exception 'Purchase receipt line not found' using errcode='P0002'; end if;
  select * into v_receipt from public.purchase_receipts where id=v_receipt_line.receipt_id;
  if v_receipt.status<>'posted' or v_receipt.purchase_order_id<>p_purchase_order_id then
   raise exception 'Only posted receipts from the selected purchase order can be invoiced' using errcode='22023'; end if;
  if v_qty>v_receipt_line.accepted_quantity then raise exception 'Invoice quantity exceeds accepted receipt quantity' using errcode='23514'; end if;
  select * into v_order_line from public.document_lines where id=v_receipt_line.purchase_order_line_id;
  select coalesce(sum(a.quantity),0) into v_invoiced
  from public.purchase_invoice_allocations a join public.document_lines il on il.id=a.invoice_line_id
  join public.documents inv on inv.id=il.document_id
  where a.receipt_line_id=v_receipt_line.id and inv.status in ('draft','posted');
  if v_invoiced+v_qty>v_receipt_line.accepted_quantity then raise exception 'Invoice quantity exceeds uninvoiced accepted quantity' using errcode='23514'; end if;
  v_discount:=case when v_order_line.quantity>0 then round(v_order_line.discount_amount*v_qty/v_order_line.quantity,2) else 0 end;
  insert into public.document_lines(document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base)
  values(v_invoice_id,v_receipt_line.product_id,v_receipt_line.variant_id,v_qty,v_order_line.unit_price,v_discount,
   greatest(0,v_qty*v_order_line.unit_price-v_discount),v_receipt_line.unit_code,v_receipt_line.conversion_to_base) returning id into v_invoice_line_id;
  insert into public.purchase_invoice_allocations(invoice_line_id,receipt_line_id,quantity,unit_code,conversion_to_base)
  values(v_invoice_line_id,v_receipt_line.id,v_qty,v_receipt_line.unit_code,v_receipt_line.conversion_to_base);
 end loop;
 return v_invoice_id;
end $$;
