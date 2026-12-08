-- Prepare only safe, direct Manager purchase-invoice drafts using confirmed full acceptance.
-- This does not post invoices or create stock movements.
create or replace function private.prepare_manager_purchase_invoice_batch_impl(p_branch_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  v_user uuid := auth.uid();
  v_doc record;
  v_meta public.purchase_invoices%rowtype;
  v_wh uuid;
  v_line_count integer;
  v_wh_count integer;
  v_cost_ok boolean;
  v_qty_ok boolean;
  v_alloc_count integer;
  v_stock_count integer;
  v_prepared integer := 0;
  v_skipped_cost integer := 0;
  v_skipped_warehouse integer := 0;
  v_skipped_other integer := 0;
  v_branch public.branches%rowtype;
begin
  if v_user is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_branch from public.branches where id=p_branch_id and is_active;
  if not found then raise exception 'Target branch is inactive or unavailable' using errcode='22023'; end if;
  if not (private.has_permission('purchases.create',p_branch_id) or private.has_permission('purchases.manage',p_branch_id)) then
    raise exception 'You do not have permission to prepare supplier invoices in this branch' using errcode='42501';
  end if;
  for v_doc in
    select d.id,d.document_number,d.organization_id,d.branch_id,d.status,d.exchange_rate,pi.warehouse_id,pi.purchase_order_id
    from public.documents d join public.purchase_invoices pi on pi.document_id=d.id
    where d.document_type='purchase_invoice' and d.document_number like 'MGR-PUR-%'
      and d.branch_id=p_branch_id and d.status='draft' and pi.purchase_order_id is null
    order by d.document_date,d.document_number for update of d,pi
  loop
    select count(*),count(distinct p.default_warehouse_id),min(p.default_warehouse_id::text)::uuid,
      coalesce(bool_and(dl.quantity>0 and dl.unit_price>0 and dl.unit_code is not null
        and dl.conversion_to_base=1 and abs(dl.line_total-dl.quantity*dl.unit_price)<=0.01
        and dl.accepted_quantity is null and dl.received_quantity is null and dl.rejected_quantity is null
        and p.is_active and p.product_kind in ('raw_material','purchased_good','finished_good')),false),
      coalesce(bool_and(dl.quantity>0 and dl.quantity is not null),false)
    into v_line_count,v_wh_count,v_wh,v_cost_ok,v_qty_ok
    from public.document_lines dl join public.products p on p.id=dl.product_id
    where dl.document_id=v_doc.id;
    select count(*) into v_alloc_count from public.purchase_invoice_allocations a
      join public.document_lines dl on dl.id=a.invoice_line_id where dl.document_id=v_doc.id;
    select count(*) into v_stock_count from public.stock_movements sm where sm.source_document_id=v_doc.id;
    if v_line_count=0 or v_alloc_count>0 or v_stock_count>0 or not v_qty_ok or v_doc.exchange_rate<>1 then
      v_skipped_other:=v_skipped_other+1; continue;
    end if;
    if not v_cost_ok then v_skipped_cost:=v_skipped_cost+1; continue; end if;
    if v_wh_count<>1 or v_wh is null
       or (v_doc.warehouse_id is not null and v_doc.warehouse_id<>v_wh)
       or not exists(select 1 from public.warehouses w where w.id=v_wh and w.branch_id=p_branch_id and w.is_active) then
      v_skipped_warehouse:=v_skipped_warehouse+1; continue;
    end if;
    select * into v_meta from public.purchase_invoices where document_id=v_doc.id for update;
    update public.document_lines set received_quantity=quantity,accepted_quantity=quantity,rejected_quantity=0
      where document_id=v_doc.id and received_quantity is null and accepted_quantity is null and rejected_quantity is null;
    if not found then v_skipped_other:=v_skipped_other+1; continue; end if;
    insert into public.purchase_invoice_allocations(invoice_line_id,receipt_line_id,quantity,unit_cost,unit_code,conversion_to_base)
      select dl.id,null,dl.quantity,dl.unit_price,dl.unit_code,dl.conversion_to_base
      from public.document_lines dl where dl.document_id=v_doc.id;
    update public.purchase_invoices set warehouse_id=coalesce(v_meta.warehouse_id,v_wh) where document_id=v_doc.id;
    insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
      values(v_doc.organization_id,v_doc.branch_id,v_user,'purchase_invoice.draft_inventory_prepared','documents',v_doc.id,
        jsonb_build_object('status','draft','warehouse_id',v_meta.warehouse_id),
        jsonb_build_object('status','draft','warehouse_id',coalesce(v_meta.warehouse_id,v_wh),
          'accepted_quantity_source','confirmed document line quantity','allocated_lines',v_line_count,'posted',false));
    v_prepared:=v_prepared+1;
  end loop;
  return jsonb_build_object('prepared',v_prepared,'skipped_cost_conflict',v_skipped_cost,
    'skipped_warehouse_conflict',v_skipped_warehouse,'skipped_other',v_skipped_other,
    'posted',0,'stock_movements_created',0);
end;
$function$;
create or replace function public.prepare_manager_purchase_invoice_batch(p_branch_id uuid)
returns jsonb language sql set search_path='public','private','pg_temp' as $function$
  select private.prepare_manager_purchase_invoice_batch_impl($1);
$function$;
revoke all on function private.prepare_manager_purchase_invoice_batch_impl(uuid) from public,anon;
grant execute on function private.prepare_manager_purchase_invoice_batch_impl(uuid) to authenticated;
revoke all on function public.prepare_manager_purchase_invoice_batch(uuid) from public,anon;
grant execute on function public.prepare_manager_purchase_invoice_batch(uuid) to authenticated;
