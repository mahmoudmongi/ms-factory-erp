
alter table public.stock_counts add column if not exists journal_id uuid references public.journals(id);
alter table public.stock_count_lines add column if not exists unit_cost numeric(18,4) not null default 0;
alter table public.stock_count_lines add column if not exists unit_code text;
alter table public.stock_movements add column if not exists stock_count_id uuid references public.stock_counts(id);
alter table public.stock_movements add column if not exists stock_count_line_id uuid references public.stock_count_lines(id);
create unique index if not exists stock_count_line_product_null_variant_uq on public.stock_count_lines(stock_count_id,product_id) where variant_id is null;
create unique index if not exists stock_count_line_product_variant_uq on public.stock_count_lines(stock_count_id,product_id,variant_id) where variant_id is not null;
drop policy if exists stock_counts_insert on public.stock_counts;
drop policy if exists stock_counts_update on public.stock_counts;
drop policy if exists stock_count_lines_insert on public.stock_count_lines;
drop policy if exists stock_count_lines_update on public.stock_count_lines;
revoke insert,update,delete on public.stock_counts from anon,authenticated;
revoke insert,update,delete on public.stock_count_lines from anon,authenticated;
grant select on public.stock_counts,public.stock_count_lines to authenticated;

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
  max(coalesce(m.unit_code,p.base_unit))
 from public.stock_movements m join public.products p on p.id=m.product_id
 where m.warehouse_id=p_warehouse_id and m.movement_date<=now() and p.product_kind<>'service'
 group by m.product_id,m.variant_id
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
 select * into v_product from public.products where id=p_product_id and organization_id=v_count.organization_id and product_kind<>'service' and is_active;
 if not found then raise exception 'Active stock product not found' using errcode='P0002'; end if;
 if p_variant_id is not null and not exists(select 1 from public.product_variants where id=p_variant_id and product_id=p_product_id) then raise exception 'Variant does not belong to product' using errcode='22023'; end if;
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
 if p_counted_quantity<0 or p_unit_cost<0 then raise exception 'Counted quantity and unit cost cannot be negative' using errcode='22023'; end if;
 update public.stock_count_lines set counted_quantity=p_counted_quantity,variance_quantity=p_counted_quantity-v_line.system_quantity,
  unit_cost=case when p_unit_cost is not null then p_unit_cost else v_line.unit_cost end,notes=nullif(trim(p_notes),'')
 where id=p_line_id;
end;$function$;

create or replace function private.post_stock_count_impl(p_stock_count_id uuid)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_count public.stock_counts%rowtype;v_branch public.branches%rowtype;v_line public.stock_count_lines%rowtype;v_product public.products%rowtype;
 v_inventory_account uuid;v_adjustment_account uuid;v_lines jsonb:='[]'::jsonb;v_movements jsonb:='[]'::jsonb;v_journal uuid;v_base_currency text;v_cost numeric;v_variance numeric;v_current_qty numeric;v_current_cost numeric;v_account_code text;v_adjustment_code text;v_total numeric:=0;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_count from public.stock_counts where id=p_stock_count_id for update;
 if not found then raise exception 'Stock count not found' using errcode='P0002'; end if;
 if v_count.status<>'counting' then raise exception 'Only an active count can be posted' using errcode='22023'; end if;
 if not private.has_permission('inventory.adjust',v_count.branch_id) or not private.has_permission('accounting.journal.create',v_count.branch_id) or not private.has_permission('accounting.journal.post',v_count.branch_id) then
  raise exception 'Inventory adjustment and accounting journal permissions are required' using errcode='42501'; end if;
 perform 1 from public.warehouses where id=v_count.warehouse_id and branch_id=v_count.branch_id for update;
 if exists(select 1 from public.stock_count_lines where stock_count_id=v_count.id and counted_quantity is null) then raise exception 'Enter counted quantity for every line before posting' using errcode='23514'; end if;
 select base_currency into v_base_currency from public.organizations where id=v_count.organization_id;
 for v_line in select * from public.stock_count_lines where stock_count_id=v_count.id order by id for update loop
  select coalesce(sum(quantity_in-quantity_out),0),case when abs(coalesce(sum(quantity_in-quantity_out),0))>0.000001 then greatest(0,coalesce(sum((quantity_in-quantity_out)*unit_cost),0)/sum(quantity_in-quantity_out)) else 0 end
   into v_current_qty,v_current_cost from public.stock_movements where warehouse_id=v_count.warehouse_id and product_id=v_line.product_id and variant_id is not distinct from v_line.variant_id;
  if abs(v_current_qty-v_line.system_quantity)>0.000001 then raise exception 'Stock changed after the count was opened for product %; refresh the count',v_line.product_id using errcode='23514'; end if;
  v_variance:=coalesce(v_line.counted_quantity,0)-v_line.system_quantity;
  if abs(v_variance)>0.000001 then
   select * into v_product from public.products where id=v_line.product_id;
   v_cost:=case when v_current_cost>0 then v_current_cost else v_line.unit_cost end;
   if v_cost<=0 then raise exception 'A positive unit cost is required for product % with no stock cost history',v_product.sku using errcode='23514'; end if;
   v_account_code:=case when v_product.product_kind in ('raw_material','accessory') then '1300' when v_product.product_kind='finished_good' then '1320' else '1330' end;
   v_adjustment_code:=case when v_variance>0 then '4900' else '6400' end;
   select id into v_inventory_account from public.chart_of_accounts where organization_id=v_count.organization_id and account_code=v_account_code and is_active and allow_posting;
   select id into v_adjustment_account from public.chart_of_accounts where organization_id=v_count.organization_id and account_code=v_adjustment_code and is_active and allow_posting;
   if v_inventory_account is null or v_adjustment_account is null then raise exception 'Configure active posting inventory account % and adjustment account % in the chart of accounts',v_account_code,v_adjustment_code using errcode='23514'; end if;
   v_total:=v_total+abs(v_variance)*v_cost;
   if v_variance>0 then
    v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_id',v_inventory_account,'debit',round(v_variance*v_cost,2),'credit',0,'currency_code',v_base_currency,'exchange_rate',1,'description','Stock count gain · '||v_product.sku),
     jsonb_build_object('account_id',v_adjustment_account,'debit',0,'credit',round(v_variance*v_cost,2),'currency_code',v_base_currency,'exchange_rate',1,'description','Stock count gain · '||v_product.sku));
   else
    v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_id',v_adjustment_account,'debit',round(abs(v_variance)*v_cost,2),'credit',0,'currency_code',v_base_currency,'exchange_rate',1,'description','Stock count shortage · '||v_product.sku),
     jsonb_build_object('account_id',v_inventory_account,'debit',0,'credit',round(abs(v_variance)*v_cost,2),'currency_code',v_base_currency,'exchange_rate',1,'description','Stock count shortage · '||v_product.sku));
   end if;
  end if;
 end loop;
 if jsonb_array_length(v_lines)>0 then
  v_journal:=private.create_journal_draft_impl(v_count.organization_id,v_count.branch_id,'JV-STOCK-'||v_count.count_number,v_count.count_date,'Stock count adjustment '||v_count.count_number,v_lines);
  perform private.post_journal_impl(v_journal);
 end if;
 for v_line in select * from public.stock_count_lines where stock_count_id=v_count.id and abs(coalesce(variance_quantity,0))>0.000001 order by id loop
  select * into v_product from public.products where id=v_line.product_id;
  v_current_cost:=case when v_line.unit_cost>0 then v_line.unit_cost else 0 end;
  v_cost:=v_current_cost;
  if v_cost<=0 then
   select case when abs(coalesce(sum(quantity_in-quantity_out),0))>0.000001 then greatest(0,coalesce(sum((quantity_in-quantity_out)*unit_cost),0)/sum(quantity_in-quantity_out)) else 0 end
   into v_cost from public.stock_movements where warehouse_id=v_count.warehouse_id and product_id=v_line.product_id and variant_id is not distinct from v_line.variant_id;
  end if;
  insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,stock_count_id,stock_count_line_id,journal_id)
  values(v_count.organization_id,v_count.branch_id,v_count.warehouse_id,v_line.product_id,v_line.variant_id,now(),'stock_count_adjustment',
   greatest(0,coalesce(v_line.variance_quantity,0)),greatest(0,-coalesce(v_line.variance_quantity,0)),v_cost,auth.uid(),abs(v_line.variance_quantity),v_line.unit_code,1,v_count.id,v_line.id,v_journal);
 end loop;
 update public.stock_counts set status='posted',approved_by=auth.uid(),posted_at=now(),journal_id=v_journal where id=v_count.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_count.organization_id,v_count.branch_id,auth.uid(),'inventory.stock_count.posted','stock_counts',v_count.id,jsonb_build_object('journal_id',v_journal,'adjustment_value',v_total));
 return v_journal;
end;$function$;

create or replace function public.create_stock_count_draft(p_organization_id uuid,p_branch_id uuid,p_warehouse_id uuid,p_count_number text,p_count_date date,p_notes text default null)
returns uuid language sql set search_path='public','private','pg_temp' as $function$ select private.create_stock_count_draft_impl($1,$2,$3,$4,$5,$6); $function$;
create or replace function public.add_stock_count_line(p_stock_count_id uuid,p_product_id uuid,p_variant_id uuid default null,p_unit_cost numeric default 0)
returns uuid language sql set search_path='public','private','pg_temp' as $function$ select private.add_stock_count_line_impl($1,$2,$3,$4); $function$;
create or replace function public.update_stock_count_line(p_line_id uuid,p_counted_quantity numeric,p_unit_cost numeric default null,p_notes text default null)
returns void language sql set search_path='public','private','pg_temp' as $function$ select private.update_stock_count_line_impl($1,$2,$3,$4); $function$;
create or replace function public.post_stock_count(p_stock_count_id uuid)
returns uuid language sql set search_path='public','private','pg_temp' as $function$ select private.post_stock_count_impl($1); $function$;

revoke all on function private.create_stock_count_draft_impl(uuid,uuid,uuid,text,date,text) from public,anon;
revoke all on function private.add_stock_count_line_impl(uuid,uuid,uuid,numeric) from public,anon;
revoke all on function private.update_stock_count_line_impl(uuid,numeric,numeric,text) from public,anon;
revoke all on function private.post_stock_count_impl(uuid) from public,anon;
grant execute on function private.create_stock_count_draft_impl(uuid,uuid,uuid,text,date,text) to authenticated;
grant execute on function private.add_stock_count_line_impl(uuid,uuid,uuid,numeric) to authenticated;
grant execute on function private.update_stock_count_line_impl(uuid,numeric,numeric,text) to authenticated;
grant execute on function private.post_stock_count_impl(uuid) to authenticated;
revoke all on function public.create_stock_count_draft(uuid,uuid,uuid,text,date,text) from public,anon;
revoke all on function public.add_stock_count_line(uuid,uuid,uuid,numeric) from public,anon;
revoke all on function public.update_stock_count_line(uuid,numeric,numeric,text) from public,anon;
revoke all on function public.post_stock_count(uuid) from public,anon;
grant execute on function public.create_stock_count_draft(uuid,uuid,uuid,text,date,text) to authenticated;
grant execute on function public.add_stock_count_line(uuid,uuid,uuid,numeric) to authenticated;
grant execute on function public.update_stock_count_line(uuid,numeric,numeric,text) to authenticated;
grant execute on function public.post_stock_count(uuid) to authenticated;
