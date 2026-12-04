
create or replace function private.create_stock_count_draft_impl(p_organization_id uuid,p_branch_id uuid,p_warehouse_id uuid,p_count_number text,p_count_date date,p_notes text default null)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_warehouse public.warehouses%rowtype;v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('inventory.adjust',p_branch_id) then raise exception 'Inventory adjustment permission required' using errcode='42501'; end if;
 if not exists(select 1 from public.branches where id=p_branch_id and organization_id=p_organization_id) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
 select * into v_warehouse from public.warehouses where id=p_warehouse_id and branch_id=p_branch_id and is_active;
 if not found then raise exception 'Active warehouse not found in selected branch' using errcode='P0002'; end if;
 if p_count_date<>current_date or nullif(trim(p_count_number),'') is null then raise exception 'Stock count must be created for today with a count number' using errcode='22023'; end if;
 insert into public.stock_counts(organization_id,branch_id,count_number,count_date,warehouse_id,status,notes,counted_by)
 values(p_organization_id,p_branch_id,upper(trim(p_count_number)),p_count_date,p_warehouse_id,'counting',nullif(trim(p_notes),''),auth.uid()) returning id into v_id;
 insert into public.stock_count_lines(stock_count_id,product_id,variant_id,system_quantity,unit_cost,unit_code)
 select v_id,m.product_id,m.variant_id,sum(m.quantity_in-m.quantity_out),
  case when abs(sum(m.quantity_in-m.quantity_out))>0.000001 then greatest(0,sum((m.quantity_in-m.quantity_out)*m.unit_cost)/sum(m.quantity_in-m.quantity_out)) else 0 end,
  p.base_unit
 from public.stock_movements m join public.products p on p.id=m.product_id
 where m.warehouse_id=p_warehouse_id and m.movement_date<=now() and p.product_kind<>'service'
 group by m.product_id,m.variant_id,p.base_unit
 having abs(sum(m.quantity_in-m.quantity_out))>0.000001;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,p_branch_id,auth.uid(),'inventory.stock_count.created','stock_counts',v_id,jsonb_build_object('warehouse_id',p_warehouse_id,'count_number',p_count_number));
 return v_id;
end;$function$;

create or replace function private.add_stock_count_line_impl(p_stock_count_id uuid,p_product_id uuid,p_variant_id uuid default null,p_unit_cost numeric default 0)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_count public.stock_counts%rowtype;v_product public.products%rowtype;v_qty numeric;v_cost numeric;v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_count from public.stock_counts where id=p_stock_count_id for update;
 if not found then raise exception 'Stock count not found' using errcode='P0002'; end if;
 if v_count.status<>'counting' or not private.has_permission('inventory.adjust',v_count.branch_id) then raise exception 'Stock count is not editable or permission is missing' using errcode='42501'; end if;
 if p_unit_cost<0 then raise exception 'Unit cost cannot be negative' using errcode='22023'; end if;
 select * into v_product from public.products where id=p_product_id and organization_id=v_count.organization_id and product_kind<>'service' and is_active;
 if not found then raise exception 'Active stock product not found' using errcode='P0002'; end if;
 if p_variant_id is not null and not exists(select 1 from public.product_variants where id=p_variant_id and product_id=p_product_id) then raise exception 'Variant does not belong to product' using errcode='22023'; end if;
 if p_variant_id is null and exists(select 1 from public.product_variants where product_id=p_product_id) then raise exception 'Select a size/color variant for this product' using errcode='22023'; end if;
 select coalesce(sum(quantity_in-quantity_out),0),case when abs(coalesce(sum(quantity_in-quantity_out),0))>0.000001 then greatest(0,coalesce(sum((quantity_in-quantity_out)*unit_cost),0)/sum(quantity_in-quantity_out)) else 0 end
 into v_qty,v_cost from public.stock_movements where warehouse_id=v_count.warehouse_id and product_id=p_product_id and variant_id is not distinct from p_variant_id;
 insert into public.stock_count_lines(stock_count_id,product_id,variant_id,system_quantity,unit_cost,unit_code)
 values(p_stock_count_id,p_product_id,p_variant_id,v_qty,case when p_unit_cost>0 then p_unit_cost else v_cost end,v_product.base_unit) returning id into v_id;
 return v_id;
end;$function$;

create or replace function private.update_stock_count_line_impl(p_line_id uuid,p_counted_quantity numeric,p_unit_cost numeric default null,p_notes text default null)
returns void language plpgsql security definer set search_path='' as $function$
declare v_line public.stock_count_lines%rowtype;v_count public.stock_counts%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_line from public.stock_count_lines where id=p_line_id for update;
 if not found then raise exception 'Stock count line not found' using errcode='P0002'; end if;
 select * into v_count from public.stock_counts where id=v_line.stock_count_id for update;
 if v_count.status<>'counting' or not private.has_permission('inventory.adjust',v_count.branch_id) then raise exception 'Stock count is not editable or permission is missing' using errcode='42501'; end if;
 if p_counted_quantity is null or p_counted_quantity<0 or (p_unit_cost is not null and p_unit_cost<0) then raise exception 'Counted quantity and unit cost are invalid' using errcode='22023'; end if;
 update public.stock_count_lines set counted_quantity=p_counted_quantity,variance_quantity=p_counted_quantity-v_line.system_quantity,
  unit_cost=case when p_unit_cost is not null then p_unit_cost else v_line.unit_cost end,notes=nullif(trim(p_notes),'')
 where id=p_line_id;
end;$function$;
