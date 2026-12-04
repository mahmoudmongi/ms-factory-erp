-- Keep exposed RPCs SECURITY INVOKER; privileged writes stay in the private schema.
create or replace function private.approve_purchase_order_impl(p_document_id uuid)
returns void language plpgsql security definer
set search_path=public,private,pg_temp as $$
declare v_document public.documents%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_document from public.documents where id=p_document_id for update;
 if not found or v_document.document_type<>'purchase_order' then raise exception 'Purchase order not found' using errcode='P0002'; end if;
 if not private.has_permission('purchases.approve',v_document.branch_id) then raise exception 'You do not have permission to approve purchase orders' using errcode='42501'; end if;
 if v_document.status<>'draft' then raise exception 'Only draft purchase orders can be approved' using errcode='22023'; end if;
 if not exists(select 1 from public.document_lines l where l.document_id=p_document_id) then raise exception 'Purchase order has no lines' using errcode='22023'; end if;
 update public.documents set status='approved' where id=p_document_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_document.organization_id,v_document.branch_id,auth.uid(),'purchase_order.approved','documents',p_document_id,jsonb_build_object('status',v_document.status),jsonb_build_object('status','approved'));
end; $$;

create or replace function public.approve_purchase_order(p_document_id uuid)
returns void language plpgsql security invoker
set search_path=public,private,pg_temp as $$
begin
 perform private.approve_purchase_order_impl(p_document_id);
end; $$;

create or replace function private.create_purchase_receipt_draft_impl(
 p_organization_id uuid,p_branch_id uuid,p_receipt_number text,p_receipt_date date,
 p_purchase_order_id uuid,p_warehouse_id uuid,p_notes text,p_lines jsonb
) returns uuid language plpgsql security definer
set search_path=public,private,pg_temp as $$
declare
 v_receipt_id uuid; v_order public.documents%rowtype; v_line jsonb;
 v_order_line public.document_lines%rowtype; v_product public.products%rowtype;
 v_received numeric(20,4); v_accepted numeric(20,4); v_rejected numeric(20,4);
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
  select coalesce(sum(rl.received_quantity),0) into v_already_received from public.purchase_receipt_lines rl join public.purchase_receipts rh on rh.id=rl.receipt_id where rl.purchase_order_line_id=v_order_line.id and rh.status='posted';
  if v_already_received+v_received>v_order_line.quantity then raise exception 'Receipt quantity exceeds the remaining purchase order quantity for line %',v_order_line.id using errcode='23514'; end if;
  v_unit_cost:=greatest(0,(v_order_line.unit_price-(v_order_line.discount_amount/nullif(v_order_line.quantity,0)))*v_order.exchange_rate);
  insert into public.purchase_receipt_lines(receipt_id,purchase_order_line_id,product_id,variant_id,received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base,unit_cost,notes)
  values(v_receipt_id,v_order_line.id,v_order_line.product_id,v_order_line.variant_id,v_received,v_accepted,v_rejected,v_product.base_unit,1,v_unit_cost,nullif(trim(v_line->>'notes'),''));
 end loop;
 return v_receipt_id;
end; $$;

create or replace function public.create_purchase_receipt_draft(
 p_organization_id uuid,p_branch_id uuid,p_receipt_number text,p_receipt_date date,
 p_purchase_order_id uuid,p_warehouse_id uuid,p_notes text,p_lines jsonb
) returns uuid language plpgsql security invoker
set search_path=public,private,pg_temp as $$
begin
 return private.create_purchase_receipt_draft_impl(
  p_organization_id,p_branch_id,p_receipt_number,p_receipt_date,p_purchase_order_id,p_warehouse_id,p_notes,p_lines
 );
end; $$;

create or replace function private.post_purchase_receipt_impl(p_receipt_id uuid)
returns void language plpgsql security definer
set search_path=public,private,pg_temp as $$
declare v_branch_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select branch_id into v_branch_id from public.purchase_receipts where id=p_receipt_id and status='draft' for update;
 if not found then raise exception 'Receipt not found or already posted' using errcode='P0002'; end if;
 if not private.has_permission('purchases.receive',v_branch_id) or not private.has_permission('inventory.move',v_branch_id) then
  raise exception 'You do not have permission to post purchase receipts to stock' using errcode='42501';
 end if;
 update public.purchase_receipts set status='posted',posted_at=now() where id=p_receipt_id;
end; $$;

create or replace function public.post_purchase_receipt(p_receipt_id uuid)
returns void language plpgsql security invoker
set search_path=public,private,pg_temp as $$
begin
 perform private.post_purchase_receipt_impl(p_receipt_id);
end; $$;

grant usage on schema private to authenticated;
grant execute on function private.approve_purchase_order_impl(uuid) to authenticated;
grant execute on function private.create_purchase_receipt_draft_impl(uuid,uuid,text,date,uuid,uuid,text,jsonb) to authenticated;
grant execute on function private.post_purchase_receipt_impl(uuid) to authenticated;

revoke all on function public.approve_purchase_order(uuid) from public,anon;
revoke all on function public.create_purchase_receipt_draft(uuid,uuid,text,date,uuid,uuid,text,jsonb) from public,anon;
revoke all on function public.post_purchase_receipt(uuid) from public,anon;
grant execute on function public.approve_purchase_order(uuid) to authenticated;
grant execute on function public.create_purchase_receipt_draft(uuid,uuid,text,date,uuid,uuid,text,jsonb) to authenticated;
grant execute on function public.post_purchase_receipt(uuid) to authenticated;
