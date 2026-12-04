create or replace function private.apply_sales_delivery_posting()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_line record;
  v_order public.documents%rowtype;
  v_available numeric;
  v_unit_cost numeric;
  v_delivered numeric;
  v_total_ordered numeric;
  v_total_delivered numeric;
  v_lock_key text;
begin
  if old.status <> 'draft' or new.status <> 'posted' then
    raise exception 'Invalid sales delivery status transition' using errcode='22023';
  end if;
  if auth.uid() is null
     or not private.has_permission('sales.post',new.branch_id)
     or not private.has_permission('inventory.move',new.branch_id) then
    raise exception 'You do not have permission to post customer deliveries' using errcode='42501';
  end if;

  select * into v_order from public.documents
  where id=new.sales_order_id and document_type='sales_order'
  for update;
  if not found or v_order.status not in ('approved','partially_delivered') then
    raise exception 'Sales order is not open for delivery' using errcode='22023';
  end if;
  if not exists(select 1 from public.sales_delivery_lines where delivery_id=new.id) then
    raise exception 'Delivery has no lines' using errcode='22023';
  end if;

  for v_line in
    select dl.id,dl.quantity,ol.id as order_line_id,ol.product_id,ol.variant_id,
           ol.quantity as ordered_quantity,p.base_unit
    from public.sales_delivery_lines dl
    join public.document_lines ol on ol.id=dl.sales_order_line_id
    join public.products p on p.id=ol.product_id
    where dl.delivery_id=new.id
    order by ol.product_id,coalesce(ol.variant_id,'00000000-0000-0000-0000-000000000000'::uuid),dl.id
  loop
    if v_line.quantity <= 0 then raise exception 'Delivery quantity must be positive' using errcode='22023'; end if;
    if not exists(select 1 from public.products p where p.id=v_line.product_id
      and p.organization_id=new.organization_id and p.is_active) then
      raise exception 'Delivery contains an invalid or inactive product' using errcode='22023';
    end if;
    v_lock_key := new.warehouse_id::text || ':' || v_line.product_id::text || ':' || coalesce(v_line.variant_id::text,'');
    perform pg_advisory_xact_lock(hashtextextended(v_lock_key,0));
    select coalesce(sum(m.quantity_in-m.quantity_out),0) into v_available
    from public.stock_movements m where m.warehouse_id=new.warehouse_id
      and m.product_id=v_line.product_id and m.variant_id is not distinct from v_line.variant_id;
    if v_available < v_line.quantity then
      raise exception 'Insufficient stock for product %: available %, requested %',
        v_line.product_id,v_available,v_line.quantity using errcode='23514';
    end if;
    select case when coalesce(sum(m.quantity_in-m.quantity_out),0)>0
      then greatest(0,sum(m.quantity_in*m.unit_cost-m.quantity_out*m.unit_cost)
        /sum(m.quantity_in-m.quantity_out)) else 0 end into v_unit_cost
    from public.stock_movements m where m.warehouse_id=new.warehouse_id
      and m.product_id=v_line.product_id and m.variant_id is not distinct from v_line.variant_id;

    -- The current delivery is already marked posted by this trigger. Draft deliveries do not count as shipped.
    select coalesce(sum(dl.quantity),0) into v_delivered
    from public.sales_delivery_lines dl join public.sales_deliveries d on d.id=dl.delivery_id
    where dl.sales_order_line_id=v_line.order_line_id and d.status='posted';
    if v_delivered > v_line.ordered_quantity then
      raise exception 'Total delivered quantity exceeds ordered quantity' using errcode='23514';
    end if;

    insert into public.stock_movements(
      organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base
    ) values (
      new.organization_id,new.branch_id,new.warehouse_id,v_line.product_id,v_line.variant_id,
      new.delivery_date::timestamptz,'sales_delivery',0,v_line.quantity,v_unit_cost,
      new.sales_order_id,auth.uid(),v_line.quantity,v_line.base_unit,1
    );
  end loop;

  select coalesce(sum(ol.quantity),0) into v_total_ordered
  from public.document_lines ol where ol.document_id=new.sales_order_id;
  select coalesce(sum(dl.quantity),0) into v_total_delivered
  from public.sales_delivery_lines dl join public.sales_deliveries d on d.id=dl.delivery_id
  where d.sales_order_id=new.sales_order_id and d.status='posted';

  update public.documents
  set status=case when v_total_delivered >= v_total_ordered then 'delivered' else 'partially_delivered' end
  where id=new.sales_order_id;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(new.organization_id,new.branch_id,auth.uid(),'sales_delivery.posted','sales_deliveries',new.id,
    jsonb_build_object('status','draft'),jsonb_build_object('status','posted','sales_order_id',new.sales_order_id));
  return new;
end;
$$;