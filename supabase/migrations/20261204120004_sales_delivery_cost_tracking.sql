create table public.sales_delivery_costs(
 sales_delivery_line_id uuid primary key references public.sales_delivery_lines(id),
 sales_delivery_id uuid not null references public.sales_deliveries(id),
 quantity numeric not null check(quantity>0),unit_cost numeric not null check(unit_cost>=0),
 total_cost numeric not null check(total_cost>=0),created_at timestamptz not null default now()
);
alter table public.sales_delivery_costs enable row level security;
create policy sales_delivery_costs_select on public.sales_delivery_costs for select to authenticated
using(exists(select 1 from public.sales_deliveries d where d.id=sales_delivery_id and private.has_permission('sales.view',d.branch_id)));
revoke all privileges on table public.sales_delivery_costs from public,anon,authenticated;
grant select on table public.sales_delivery_costs to authenticated;
CREATE OR REPLACE FUNCTION private.apply_sales_delivery_posting()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
 v_line record; v_order public.documents%rowtype; v_available numeric; v_cost numeric;
 v_delivered numeric; v_ordered numeric; v_total_delivered numeric; v_lock_key text;
begin
 if old.status<>'draft' or new.status<>'posted' then raise exception 'Invalid sales delivery status transition' using errcode='22023'; end if;
 if auth.uid() is null or not private.has_permission('sales.post',new.branch_id) or not private.has_permission('inventory.move',new.branch_id) then
  raise exception 'You do not have permission to post customer deliveries' using errcode='42501'; end if;
 select * into v_order from public.documents where id=new.sales_order_id and document_type='sales_order' for update;
 if not found or v_order.status not in ('approved','partially_delivered') then raise exception 'Sales order is not open for delivery' using errcode='22023'; end if;
 if not exists(select 1 from public.sales_delivery_lines where delivery_id=new.id) then raise exception 'Delivery has no lines' using errcode='22023'; end if;
 for v_line in
  select dl.id,dl.quantity,ol.id order_line_id,ol.product_id,ol.variant_id,ol.quantity ordered_quantity,p.base_unit
  from public.sales_delivery_lines dl join public.document_lines ol on ol.id=dl.sales_order_line_id
  join public.products p on p.id=ol.product_id where dl.delivery_id=new.id
  order by ol.product_id,coalesce(ol.variant_id,'00000000-0000-0000-0000-000000000000'::uuid),dl.id
 loop
  if v_line.quantity<=0 or not exists(select 1 from public.products p where p.id=v_line.product_id and p.organization_id=new.organization_id and p.is_active) then
   raise exception 'Delivery contains an invalid product or quantity' using errcode='22023'; end if;
  v_lock_key:=new.warehouse_id::text||':'||v_line.product_id::text||':'||coalesce(v_line.variant_id::text,'');
  perform pg_advisory_xact_lock(hashtextextended(v_lock_key,0));
  select coalesce(sum(m.quantity_in-m.quantity_out),0) into v_available from public.stock_movements m
   where m.warehouse_id=new.warehouse_id and m.product_id=v_line.product_id and m.variant_id is not distinct from v_line.variant_id;
  if v_available<v_line.quantity then raise exception 'Insufficient stock for product %: available %, requested %',v_line.product_id,v_available,v_line.quantity using errcode='23514'; end if;
  select case when coalesce(sum(m.quantity_in-m.quantity_out),0)>0 then greatest(0,
    sum(m.quantity_in*m.unit_cost-m.quantity_out*m.unit_cost)/sum(m.quantity_in-m.quantity_out)) else 0 end into v_cost
   from public.stock_movements m where m.warehouse_id=new.warehouse_id and m.product_id=v_line.product_id and m.variant_id is not distinct from v_line.variant_id;
  select coalesce(sum(dl.quantity),0) into v_delivered from public.sales_delivery_lines dl join public.sales_deliveries d on d.id=dl.delivery_id
   where dl.sales_order_line_id=v_line.order_line_id and d.status='posted';
  if v_delivered>v_line.ordered_quantity then raise exception 'Total delivered quantity exceeds ordered quantity' using errcode='23514'; end if;
  insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
   quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base)
  values(new.organization_id,new.branch_id,new.warehouse_id,v_line.product_id,v_line.variant_id,new.delivery_date::timestamptz,
   'sales_delivery',0,v_line.quantity,v_cost,new.sales_order_id,auth.uid(),v_line.quantity,v_line.base_unit,1);
  insert into public.sales_delivery_costs(sales_delivery_line_id,sales_delivery_id,quantity,unit_cost,total_cost)
  values(v_line.id,new.id,v_line.quantity,v_cost,v_line.quantity*v_cost);
 end loop;
 select coalesce(sum(quantity),0) into v_ordered from public.document_lines where document_id=new.sales_order_id;
 select coalesce(sum(dl.quantity),0) into v_total_delivered from public.sales_delivery_lines dl join public.sales_deliveries d on d.id=dl.delivery_id
  where d.sales_order_id=new.sales_order_id and d.status='posted';
 update public.documents set status=case when v_total_delivered>=v_ordered then 'delivered' else 'partially_delivered' end where id=new.sales_order_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(new.organization_id,new.branch_id,auth.uid(),'sales_delivery.posted','sales_deliveries',new.id,
 jsonb_build_object('status','draft'),jsonb_build_object('status','posted','sales_order_id',new.sales_order_id));
 return new;
end $function$

