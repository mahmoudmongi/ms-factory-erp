
create or replace function private.create_sales_invoice_one_step_impl(p_organization_id uuid,p_branch_id uuid,p_party_id uuid,p_warehouse_id uuid,p_invoice_number text,p_invoice_date date,p_currency_code text,p_exchange_rate numeric,p_lines jsonb)
returns uuid language plpgsql security definer set search_path='public','private','pg_temp' as $function$
declare v_order_id uuid;v_delivery_id uuid;v_invoice_id uuid;v_order_number text;v_delivery_number text;v_delivery_lines jsonb;v_allocations jsonb;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not exists(select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
 if not private.has_permission('sales.create',p_branch_id) or not private.has_permission('sales.approve',p_branch_id)
  or not private.has_permission('sales.post',p_branch_id) or not private.has_permission('inventory.move',p_branch_id)
  or not private.has_permission('accounting.journal.post',p_branch_id) then
  raise exception 'One-step sales invoicing requires sales create, approve, post, inventory movement and journal posting permissions' using errcode='42501'; end if;
 if jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then raise exception 'At least one sales line is required' using errcode='22023'; end if;
 v_order_number:='SO-AUTO-'||to_char(clock_timestamp(),'YYYYMMDDHH24MISSMS')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,5));
 v_delivery_number:='DN-AUTO-'||to_char(clock_timestamp(),'YYYYMMDDHH24MISSMS')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,5));
 v_order_id:=public.create_draft_trade_document(p_organization_id,p_branch_id,'sales_order',v_order_number,p_invoice_date,p_party_id,p_currency_code,p_exchange_rate,'Created with one-step sales invoice',p_lines);
 perform private.approve_sales_order_impl(v_order_id);
 select jsonb_agg(jsonb_build_object('sales_order_line_id',l.id,'quantity',l.quantity)) into v_delivery_lines from public.document_lines l where l.document_id=v_order_id;
 v_delivery_id:=private.create_sales_delivery_draft_impl(v_order_id,p_warehouse_id,v_delivery_number,p_invoice_date,v_delivery_lines,'Auto-created from one-step sales invoice');
 perform private.post_sales_delivery_impl(v_delivery_id);
 select jsonb_agg(jsonb_build_object('delivery_line_id',dl.id,'quantity',dl.quantity)) into v_allocations from public.sales_delivery_lines dl where dl.delivery_id=v_delivery_id;
 v_invoice_id:=private.create_sales_invoice_draft_impl(v_order_id,p_invoice_number,p_invoice_date,v_allocations);
 perform private.post_sales_invoice_impl(v_invoice_id);
 return v_invoice_id;
end;$function$;

create or replace function private.create_purchase_invoice_one_step_impl(p_organization_id uuid,p_branch_id uuid,p_party_id uuid,p_warehouse_id uuid,p_invoice_number text,p_invoice_date date,p_currency_code text,p_exchange_rate numeric,p_lines jsonb)
returns uuid language plpgsql security definer set search_path='public','private','pg_temp' as $function$
declare v_order_id uuid;v_receipt_id uuid;v_invoice_id uuid;v_order_number text;v_receipt_number text;v_receipt_payload jsonb:='[]'::jsonb;v_allocations jsonb;v_line jsonb;v_order_line_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not exists(select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
 if not private.has_permission('purchases.create',p_branch_id) or not private.has_permission('purchases.approve',p_branch_id)
  or not private.has_permission('purchases.receive',p_branch_id) or not private.has_permission('purchases.post',p_branch_id)
  or not private.has_permission('inventory.move',p_branch_id) or not private.has_permission('accounting.journal.post',p_branch_id) then
  raise exception 'One-step purchase invoicing requires purchase create, approve, receive, post, inventory movement and journal posting permissions' using errcode='42501'; end if;
 if jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then raise exception 'At least one purchase line is required' using errcode='22023'; end if;
 if exists(select 1 from jsonb_array_elements(p_lines) x group by x->>'product_id',coalesce(x->>'variant_id','') having count(*)>1) then raise exception 'Combine duplicate product/variant lines before one-step invoicing' using errcode='22023'; end if;
 if exists(select 1 from jsonb_array_elements(p_lines) x where coalesce((x->>'received_quantity')::numeric,coalesce((x->>'quantity')::numeric,0))<=0
  or coalesce((x->>'accepted_quantity')::numeric,coalesce((x->>'quantity')::numeric,0))<0 or coalesce((x->>'rejected_quantity')::numeric,0)<0
  or coalesce((x->>'received_quantity')::numeric,coalesce((x->>'quantity')::numeric,0))<>coalesce((x->>'accepted_quantity')::numeric,coalesce((x->>'quantity')::numeric,0))+coalesce((x->>'rejected_quantity')::numeric,0))
 then raise exception 'Each received quantity must equal accepted plus rejected quantities' using errcode='22023'; end if;
 v_order_number:='PO-AUTO-'||to_char(clock_timestamp(),'YYYYMMDDHH24MISSMS')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,5));
 v_receipt_number:='GR-AUTO-'||to_char(clock_timestamp(),'YYYYMMDDHH24MISSMS')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,5));
 v_order_id:=public.create_draft_trade_document(p_organization_id,p_branch_id,'purchase_order',v_order_number,p_invoice_date,p_party_id,p_currency_code,p_exchange_rate,'Created with one-step supplier invoice',p_lines);
 perform private.approve_purchase_order_impl(v_order_id);
 for v_line in select value from jsonb_array_elements(p_lines) loop
  select l.id into v_order_line_id from public.document_lines l where l.document_id=v_order_id and l.product_id=(v_line->>'product_id')::uuid
   and l.variant_id is not distinct from nullif(v_line->>'variant_id','')::uuid;
  if v_order_line_id is null then raise exception 'Could not map purchase line to its order line' using errcode='23514'; end if;
  v_receipt_payload:=v_receipt_payload||jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_order_line_id,
   'received_quantity',coalesce((v_line->>'received_quantity')::numeric,(v_line->>'quantity')::numeric),
   'accepted_quantity',coalesce((v_line->>'accepted_quantity')::numeric,(v_line->>'quantity')::numeric),
   'rejected_quantity',coalesce((v_line->>'rejected_quantity')::numeric,0)));
 end loop;
 v_receipt_id:=private.create_purchase_receipt_draft_impl(p_organization_id,p_branch_id,v_receipt_number,p_invoice_date,v_order_id,p_warehouse_id,'Auto-created from one-step supplier invoice',v_receipt_payload);
 perform private.post_purchase_receipt_impl(v_receipt_id);
 select jsonb_agg(jsonb_build_object('receipt_line_id',rl.id,'quantity',rl.accepted_quantity)) into v_allocations from public.purchase_receipt_lines rl where rl.receipt_id=v_receipt_id and rl.accepted_quantity>0;
 if v_allocations is null or jsonb_array_length(v_allocations)=0 then raise exception 'At least one accepted quantity is required for supplier invoicing' using errcode='22023'; end if;
 v_invoice_id:=private.create_purchase_invoice_draft_impl(v_order_id,p_invoice_number,p_invoice_date,v_allocations);
 perform private.post_purchase_invoice_impl(v_invoice_id);
 return v_invoice_id;
end;$function$;
