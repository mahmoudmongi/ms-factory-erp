-- Safe warehouse assignment for draft invoices through authenticated RPCs.
create or replace function private.set_purchase_invoice_draft_warehouse_impl(p_invoice_id uuid,p_warehouse_id uuid)
returns void language plpgsql security definer set search_path = '' as $function$
declare v_doc public.documents%rowtype; v_warehouse public.warehouses%rowtype; v_meta public.purchase_invoices%rowtype; v_source_count integer:=0; v_source_warehouse uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.documents where id=p_invoice_id and document_type='purchase_invoice' for update;
 if not found then raise exception 'Supplier invoice not found' using errcode='P0002'; end if;
 if v_doc.status<>'draft' then raise exception 'Only draft supplier invoices can change warehouse' using errcode='22023'; end if;
 if not (private.has_permission('purchases.create',v_doc.branch_id) or private.has_permission('purchases.manage',v_doc.branch_id)) then
  raise exception 'You do not have permission to edit supplier invoice warehouse in this branch' using errcode='42501';
 end if;
 select * into v_meta from public.purchase_invoices where document_id=p_invoice_id for update;
 if not found then raise exception 'Supplier invoice metadata is missing' using errcode='23514'; end if;
 select * into v_warehouse from public.warehouses where id=p_warehouse_id and branch_id=v_doc.branch_id and is_active;
 if not found then raise exception 'Selected warehouse is inactive or belongs to another branch' using errcode='22023'; end if;
 select count(distinct r.warehouse_id),(array_agg(distinct r.warehouse_id))[1]
 into v_source_count,v_source_warehouse
 from public.purchase_invoice_allocations a
 join public.document_lines dl on dl.id=a.invoice_line_id
 join public.purchase_receipt_lines rl on rl.id=a.receipt_line_id
 join public.purchase_receipts r on r.id=rl.receipt_id
 where dl.document_id=p_invoice_id and a.receipt_line_id is not null;
 if v_source_count>1 then raise exception 'Invoice allocations refer to more than one receiving warehouse; split the invoice before changing warehouse' using errcode='22023';
 elsif v_source_count=1 and v_source_warehouse<>p_warehouse_id then raise exception 'Warehouse must match the linked goods receipt' using errcode='22023'; end if;
 update public.purchase_invoices set warehouse_id=p_warehouse_id where document_id=p_invoice_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'purchase_invoice.draft_warehouse_updated','purchase_invoices',p_invoice_id,
 jsonb_build_object('warehouse_id',v_meta.warehouse_id),jsonb_build_object('warehouse_id',p_warehouse_id));
end;$function$;
create or replace function public.set_purchase_invoice_draft_warehouse(p_invoice_id uuid,p_warehouse_id uuid)
returns void language sql set search_path='public','private','pg_temp' as $function$
 select private.set_purchase_invoice_draft_warehouse_impl($1,$2);
$function$;

create or replace function private.set_sales_invoice_draft_warehouse_impl(p_invoice_id uuid,p_warehouse_id uuid)
returns void language plpgsql security definer set search_path = '' as $function$
declare v_doc public.documents%rowtype; v_warehouse public.warehouses%rowtype; v_meta public.sales_invoices%rowtype; v_source_count integer:=0; v_source_warehouse uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.documents where id=p_invoice_id and document_type='sales_invoice' for update;
 if not found then raise exception 'Sales invoice not found' using errcode='P0002'; end if;
 if v_doc.status<>'draft' then raise exception 'Only draft sales invoices can change warehouse' using errcode='22023'; end if;
 if not (private.has_permission('sales.create',v_doc.branch_id) or private.has_permission('sales.manage',v_doc.branch_id)) then
  raise exception 'You do not have permission to edit sales invoice warehouse in this branch' using errcode='42501';
 end if;
 select * into v_meta from public.sales_invoices where document_id=p_invoice_id for update;
 if not found then raise exception 'Sales invoice metadata is missing' using errcode='23514'; end if;
 select * into v_warehouse from public.warehouses where id=p_warehouse_id and branch_id=v_doc.branch_id and is_active;
 if not found then raise exception 'Selected warehouse is inactive or belongs to another branch' using errcode='22023'; end if;
 select count(distinct d.warehouse_id),(array_agg(distinct d.warehouse_id))[1]
 into v_source_count,v_source_warehouse
 from public.sales_invoice_allocations a
 join public.document_lines dl on dl.id=a.invoice_line_id
 join public.sales_delivery_lines sl on sl.id=a.delivery_line_id
 join public.sales_deliveries d on d.id=sl.delivery_id
 where dl.document_id=p_invoice_id and a.delivery_line_id is not null;
 if v_source_count>1 then raise exception 'Invoice allocations refer to more than one issue warehouse; split the invoice before changing warehouse' using errcode='22023';
 elsif v_source_count=1 and v_source_warehouse<>p_warehouse_id then raise exception 'Warehouse must match the linked sales delivery' using errcode='22023'; end if;
 update public.sales_invoices set warehouse_id=p_warehouse_id where document_id=p_invoice_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'sales_invoice.draft_warehouse_updated','sales_invoices',p_invoice_id,
 jsonb_build_object('warehouse_id',v_meta.warehouse_id),jsonb_build_object('warehouse_id',p_warehouse_id));
end;$function$;
create or replace function public.set_sales_invoice_draft_warehouse(p_invoice_id uuid,p_warehouse_id uuid)
returns void language sql set search_path='public','private','pg_temp' as $function$
 select private.set_sales_invoice_draft_warehouse_impl($1,$2);
$function$;

revoke all on function private.set_purchase_invoice_draft_warehouse_impl(uuid,uuid) from public,anon;
grant execute on function private.set_purchase_invoice_draft_warehouse_impl(uuid,uuid) to authenticated;
revoke all on function private.set_sales_invoice_draft_warehouse_impl(uuid,uuid) from public,anon;
grant execute on function private.set_sales_invoice_draft_warehouse_impl(uuid,uuid) to authenticated;
revoke all on function public.set_purchase_invoice_draft_warehouse(uuid,uuid) from public,anon;
grant execute on function public.set_purchase_invoice_draft_warehouse(uuid,uuid) to authenticated;
revoke all on function public.set_sales_invoice_draft_warehouse(uuid,uuid) from public,anon;
grant execute on function public.set_sales_invoice_draft_warehouse(uuid,uuid) to authenticated;
