
create unique index if not exists stock_counts_branch_number_uq on public.stock_counts(branch_id,count_number);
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
 if p_variant_id is null and exists(select 1 from public.product_variants where product_id=p_product_id) then raise exception 'Select a size/color variant for this product' using errcode='22023'; end if;
 select coalesce(sum(quantity_in-quantity_out),0),case when abs(coalesce(sum(quantity_in-quantity_out),0))>0.000001 then greatest(0,coalesce(sum((quantity_in-quantity_out)*unit_cost),0)/sum(quantity_in-quantity_out)) else 0 end
 into v_qty,v_cost from public.stock_movements where warehouse_id=v_count.warehouse_id and product_id=p_product_id and variant_id is not distinct from p_variant_id;
 insert into public.stock_count_lines(stock_count_id,product_id,variant_id,system_quantity,unit_cost,unit_code)
 values(p_stock_count_id,p_product_id,p_variant_id,v_qty,case when p_unit_cost>0 then p_unit_cost else v_cost end,v_product.base_unit) returning id into v_id;
 return v_id;
end;$function$;

create or replace function private.post_stock_count_impl(p_stock_count_id uuid)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_count public.stock_counts%rowtype;v_branch public.branches%rowtype;v_line public.stock_count_lines%rowtype;v_product public.products%rowtype;
 v_inventory_account uuid;v_adjustment_account uuid;v_lines jsonb:='[]'::jsonb;v_journal uuid;v_base_currency text;v_cost numeric;v_variance numeric;v_current_qty numeric;v_current_cost numeric;v_account_code text;v_adjustment_code text;v_total numeric:=0;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_count from public.stock_counts where id=p_stock_count_id for update;
 if not found then raise exception 'Stock count not found' using errcode='P0002'; end if;
 if v_count.status<>'counting' then raise exception 'Only an active count can be posted' using errcode='22023'; end if;
 if not private.has_permission('inventory.adjust',v_count.branch_id) or not private.has_permission('accounting.journal.create',v_count.branch_id) or not private.has_permission('accounting.journal.post',v_count.branch_id) then
  raise exception 'Inventory adjustment and accounting journal permissions are required' using errcode='42501'; end if;
 perform 1 from public.warehouses where id=v_count.warehouse_id and branch_id=v_count.branch_id for update;
 if not exists(select 1 from public.stock_count_lines where stock_count_id=v_count.id) then raise exception 'Add at least one stock count line' using errcode='23514'; end if;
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
   update public.stock_count_lines set unit_cost=v_cost where id=v_line.id;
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
  insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,stock_count_id,stock_count_line_id,journal_id)
  values(v_count.organization_id,v_count.branch_id,v_count.warehouse_id,v_line.product_id,v_line.variant_id,now(),'stock_count_adjustment',
   greatest(0,coalesce(v_line.variance_quantity,0)),greatest(0,-coalesce(v_line.variance_quantity,0)),v_line.unit_cost,auth.uid(),abs(v_line.variance_quantity),v_line.unit_code,1,v_count.id,v_line.id,v_journal);
 end loop;
 update public.stock_counts set status='posted',approved_by=auth.uid(),posted_at=now(),journal_id=v_journal where id=v_count.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_count.organization_id,v_count.branch_id,auth.uid(),'inventory.stock_count.posted','stock_counts',v_count.id,jsonb_build_object('journal_id',v_journal,'adjustment_value',v_total));
 return v_journal;
end;$function$;
