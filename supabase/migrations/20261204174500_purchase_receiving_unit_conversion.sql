-- Purchase receipts accept configured alternate purchase units while tracking ordered quantities in the product base unit.
-- All quantity comparisons and order completion checks are normalized to base units.
CREATE OR REPLACE FUNCTION private.create_purchase_receipt_draft_impl(p_organization_id uuid, p_branch_id uuid, p_receipt_number text, p_receipt_date date, p_purchase_order_id uuid, p_warehouse_id uuid, p_notes text, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
 v_receipt_id uuid; v_order public.documents%rowtype; v_line jsonb;
 v_order_line public.document_lines%rowtype; v_product public.products%rowtype;
 v_received numeric(20,4); v_accepted numeric(20,4); v_rejected numeric(20,4); v_conversion numeric(20,6); v_base_received numeric(20,4); v_unit_code text;
 v_already_received numeric(20,4); v_unit_cost numeric(20,4);
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('purchases.receive',p_branch_id) then raise exception 'You do not have permission to receive purchases' using errcode='42501'; end if;
 if nullif(trim(p_receipt_number),'') is null or p_receipt_date is null then raise exception 'Receipt number and date are required' using errcode='22023'; end if;
 if jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then raise exception 'At least one receipt line is required' using errcode='22023'; end if;
 if exists(select 1 from jsonb_array_elements(p_lines) x where coalesce((x->>'received_quantity')::numeric,0)<=0 or coalesce((x->>'accepted_quantity')::numeric,-1)<0 or coalesce((x->>'rejected_quantity')::numeric,-1)<0 or coalesce((x->>'received_quantity')::numeric,0)<>coalesce((x->>'accepted_quantity')::numeric,0)+coalesce((x->>'rejected_quantity')::numeric,0)) then raise exception 'Received quantity must equal accepted plus rejected quantities' using errcode='22023'; end if;
 if exists(select 1 from jsonb_array_elements(p_lines) x group by x->>'purchase_order_line_id' having count(*)>1) then raise exception 'A purchase order line can appear only once per receipt' using errcode='22023'; end if;
 select * into v_order from public.documents where id=p_purchase_order_id and organization_id=p_organization_id and branch_id=p_branch_id and document_type='purchase_order' for update;
 if not found or v_order.status not in ('approved','partially_received') then raise exception 'Purchase order must be approved before receiving goods' using errcode='22023'; end if;
 if not exists(select 1 from public.warehouses w where w.id=p_warehouse_id and w.branch_id=p_branch_id and w.is_active) then raise exception 'Receiving warehouse is invalid or inactive' using errcode='22023'; end if;
 insert into public.purchase_receipts(organization_id,branch_id,receipt_number,receipt_date,purchase_order_id,warehouse_id,status,notes,received_by)
 values(p_organization_id,p_branch_id,upper(trim(p_receipt_number)),p_receipt_date,p_purchase_order_id,p_warehouse_id,'draft',nullif(trim(p_notes),''),auth.uid()) returning id into v_receipt_id;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  select * into v_order_line from public.document_lines where id=(v_line->>'purchase_order_line_id')::uuid and document_id=p_purchase_order_id for update;
  if not found then raise exception 'A receipt line does not belong to the selected purchase order' using errcode='22023'; end if;
  select * into v_product from public.products where id=v_order_line.product_id and organization_id=p_organization_id and is_active;
  if not found then raise exception 'Purchase order contains an invalid or inactive product' using errcode='22023'; end if;
  v_received:=(v_line->>'received_quantity')::numeric; v_accepted:=(v_line->>'accepted_quantity')::numeric; v_rejected:=(v_line->>'rejected_quantity')::numeric;
  v_unit_code:=coalesce(nullif(trim(v_line->>'unit_code'),''),v_product.base_unit);
  v_conversion:=coalesce(nullif(v_line->>'conversion_to_base','')::numeric,1);
  if v_conversion<=0 then raise exception 'Purchase unit conversion must be positive' using errcode='22023'; end if;
  if v_unit_code=v_product.base_unit then
   if v_conversion<>1 then raise exception 'Base unit conversion must equal one' using errcode='22023'; end if;
  elsif not exists(select 1 from public.product_units pu where pu.product_id=v_product.id and pu.unit_code=v_unit_code and pu.conversion_to_base=v_conversion and pu.is_purchase_unit) then
   raise exception 'Purchase unit conversion is not configured for product %',v_product.sku using errcode='22023';
  end if;
  v_base_received:=v_received*v_conversion;
  select coalesce(sum(rl.received_quantity*rl.conversion_to_base),0) into v_already_received from public.purchase_receipt_lines rl join public.purchase_receipts rh on rh.id=rl.receipt_id where rl.purchase_order_line_id=v_order_line.id and rh.status='posted';
  if v_already_received+v_base_received>v_order_line.quantity then raise exception 'Receipt quantity exceeds the remaining purchase order quantity for line %',v_order_line.id using errcode='23514'; end if;
  v_unit_cost:=greatest(0,(v_order_line.unit_price-(v_order_line.discount_amount/nullif(v_order_line.quantity,0)))*v_order.exchange_rate);
  insert into public.purchase_receipt_lines(receipt_id,purchase_order_line_id,product_id,variant_id,received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base,unit_cost,notes)
  values(v_receipt_id,v_order_line.id,v_order_line.product_id,v_order_line.variant_id,v_received,v_accepted,v_rejected,v_unit_code,v_conversion,v_unit_cost,nullif(trim(v_line->>'notes'),''));
 end loop;
 return v_receipt_id;
end; $function$


CREATE OR REPLACE FUNCTION private.apply_purchase_receipt_posting()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_line public.purchase_receipt_lines%rowtype; v_order public.documents%rowtype;
 v_order_line public.document_lines%rowtype; v_already_received numeric(20,4);
 v_base_quantity numeric(20,4); v_lock_key text;
begin
 if old.status<>'draft' or new.status<>'posted' then raise exception 'Invalid purchase receipt status transition' using errcode='22023'; end if;
 if auth.uid() is null or not private.has_permission('purchases.receive',new.branch_id) or not private.has_permission('inventory.move',new.branch_id) then raise exception 'You do not have permission to post purchase receipts to stock' using errcode='42501'; end if;
 select * into v_order from public.documents where id=new.purchase_order_id for update;
 if not found or v_order.status not in ('approved','partially_received') then raise exception 'Purchase order is not approved for receiving' using errcode='22023'; end if;
 if v_order.organization_id<>new.organization_id or v_order.branch_id<>new.branch_id then raise exception 'Purchase receipt and order scope do not match' using errcode='22023'; end if;
 if not exists(select 1 from public.purchase_receipt_lines where receipt_id=new.id) then raise exception 'Purchase receipt has no lines' using errcode='22023'; end if;
 for v_line in select * from public.purchase_receipt_lines where receipt_id=new.id order by purchase_order_line_id loop
  select * into v_order_line from public.document_lines where id=v_line.purchase_order_line_id and document_id=new.purchase_order_id for update;
  if not found or v_order_line.product_id<>v_line.product_id or v_order_line.variant_id is distinct from v_line.variant_id then raise exception 'Receipt line no longer matches its purchase order line' using errcode='22023'; end if;
  select coalesce(sum(rl.received_quantity*rl.conversion_to_base),0) into v_already_received from public.purchase_receipt_lines rl join public.purchase_receipts rh on rh.id=rl.receipt_id where rl.purchase_order_line_id=v_order_line.id and rh.status='posted' and rh.id<>new.id;
  if v_already_received+(v_line.received_quantity*v_line.conversion_to_base)>v_order_line.quantity then raise exception 'Posted receipts exceed ordered quantity for line %',v_order_line.id using errcode='23514'; end if;
  if v_line.received_quantity<>v_line.accepted_quantity+v_line.rejected_quantity or v_line.accepted_quantity<0 or v_line.rejected_quantity<0 then raise exception 'Receipt accepted/rejected quantities are invalid' using errcode='22023'; end if;
  if v_line.accepted_quantity>0 then
   v_base_quantity:=v_line.accepted_quantity*v_line.conversion_to_base;
   v_lock_key:=new.warehouse_id::text||':'||v_line.product_id::text||':'||coalesce(v_line.variant_id::text,'');
   perform pg_advisory_xact_lock(hashtextextended(v_lock_key,0));
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base,purchase_receipt_id,purchase_receipt_line_id)
   values(new.organization_id,new.branch_id,new.warehouse_id,v_line.product_id,v_line.variant_id,new.receipt_date::timestamptz,'purchase_receipt_in',v_base_quantity,0,v_line.unit_cost,new.purchase_order_id,auth.uid(),v_line.accepted_quantity,v_line.unit_code,v_line.conversion_to_base,new.id,v_line.id);
  end if;
 end loop;
 update public.documents d set status=case when not exists(
  select 1 from public.document_lines ol where ol.document_id=d.id and
   (select coalesce(sum(rl.received_quantity*rl.conversion_to_base),0) from public.purchase_receipt_lines rl join public.purchase_receipts rh on rh.id=rl.receipt_id where rl.purchase_order_line_id=ol.id and rh.status='posted' and rh.id<>new.id)
   +coalesce((select sum(rl2.received_quantity*rl2.conversion_to_base) from public.purchase_receipt_lines rl2 where rl2.receipt_id=new.id and rl2.purchase_order_line_id=ol.id),0)<ol.quantity
 ) then 'received' else 'partially_received' end where d.id=new.purchase_order_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(new.organization_id,new.branch_id,auth.uid(),'purchase_receipt.posted','purchase_receipts',new.id,jsonb_build_object('purchase_order_id',new.purchase_order_id,'warehouse_id',new.warehouse_id,'receipt_number',new.receipt_number));
 return new;
end; $function$

