-- Colour tracking belongs to every stocked item, not just finished goods.
--  * An item can be switched to colour tracking at any time (raw material, semi-finished,
--    purchased goods, finished good); catalogue colours become variants of that same item.
--  * A colour-tracked item may not receive a stock movement without a catalogue colour, so the
--    balances per colour always add up to the item balance.
--  * Production output may be received under a different colour than the order, because the
--    material colour and the finished colour are independent facts.
--  * Balances per colour expose received/issued quantities as well as the net balance.

-- ---------------------------------------------------------------- colour tracking on the item
create or replace function private.set_product_colors_impl(
  p_product_id uuid,
  p_color_ids uuid[],
  p_track boolean default true
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_ids uuid[];
  v_color_id uuid;
  v_linked integer := 0;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_product from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Item not found' using errcode = 'P0002';
  end if;
  if not private.has_org_permission(array['colors.manage','products.manage'], v_product.organization_id) then
    raise exception 'Colour management permission required' using errcode = '42501';
  end if;
  if v_product.product_kind = 'service' then
    raise exception 'A service is not stocked, so it cannot track colours' using errcode = '22023';
  end if;

  if coalesce(p_track, true) then
    select array_agg(distinct c) into v_ids
    from unnest(coalesce(p_color_ids, '{}'::uuid[])) c
    where c is not null;
    if v_ids is null or array_length(v_ids, 1) = 0 then
      raise exception 'Choose at least one colour for this item' using errcode = '22023';
    end if;

    foreach v_color_id in array v_ids loop
      if not exists (
        select 1 from public.colors c
        where c.id = v_color_id and c.organization_id = v_product.organization_id
      ) then
        raise exception 'Colour does not belong to this item organization' using errcode = '23514';
      end if;
      perform private.ensure_product_color_variant_impl(p_product_id, v_color_id, null);
      v_linked := v_linked + 1;
    end loop;

    update public.products set has_colors = true where id = p_product_id and not has_colors;
  else
    if exists (
      select 1
      from public.stock_movements sm
      join public.product_variants pv on pv.id = sm.variant_id
      where sm.product_id = p_product_id and pv.color_id is not null
    ) then
      raise exception 'This item already has colour movements; deactivate the colour instead of turning tracking off'
        using errcode = '23514';
    end if;
    update public.products set has_colors = false where id = p_product_id;
  end if;

  insert into public.audit_log(organization_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_product.organization_id, (select auth.uid()),
    case when coalesce(p_track, true) then 'colors.item_tracking_enabled' else 'colors.item_tracking_disabled' end,
    'products', p_product_id,
    jsonb_build_object('has_colors', v_product.has_colors),
    jsonb_build_object('has_colors', coalesce(p_track, true), 'colors', to_jsonb(coalesce(v_ids, '{}'::uuid[]))));
  return v_linked;
end $$;

create or replace function public.set_product_colors(
  p_product_id uuid,
  p_color_ids uuid[],
  p_track boolean default true
) returns integer
language sql
set search_path = ''
as $$ select private.set_product_colors_impl(p_product_id, p_color_ids, p_track); $$;

revoke all on function private.set_product_colors_impl(uuid,uuid[],boolean) from public, anon;
revoke all on function public.set_product_colors(uuid,uuid[],boolean) from public, anon;
grant execute on function private.set_product_colors_impl(uuid,uuid[],boolean) to authenticated;
grant execute on function public.set_product_colors(uuid,uuid[],boolean) to authenticated;

-- ------------------------------------------------------- colour required on every movement
-- Application sessions must state the colour of a colour-tracked item. Imports and repairs run
-- without a user session and stay possible, which is also how historical rows are loaded.
create or replace function private.enforce_color_tracked_movement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_has_colors boolean;
  v_color_id uuid;
begin
  if (select auth.uid()) is null then
    return new;
  end if;
  select p.has_colors into v_has_colors from public.products p where p.id = new.product_id;
  if not coalesce(v_has_colors, false) then
    return new;
  end if;
  if new.variant_id is null then
    -- The outbound leg of an opening-balance reclassification leaves the unclassified bucket;
    -- that bucket has no colour by definition. Only the allocation RPC writes this type.
    if new.movement_type = 'color_allocation' then
      return new;
    end if;
    raise exception 'This item tracks colours: choose the colour of this movement' using errcode = '23514';
  end if;
  select pv.color_id into v_color_id
  from public.product_variants pv
  where pv.id = new.variant_id and pv.product_id = new.product_id;
  if v_color_id is null then
    raise exception 'The chosen variant has no catalogue colour; link the colour first' using errcode = '23514';
  end if;
  return new;
end $$;

revoke all on function private.enforce_color_tracked_movement() from public, anon, authenticated;

drop trigger if exists stock_movements_color_required on public.stock_movements;
create trigger stock_movements_color_required
  before insert on public.stock_movements
  for each row execute function private.enforce_color_tracked_movement();

-- ------------------------------------------------------- receive production under a colour
create or replace function private.receive_production_output_impl(
  p_order_id uuid, p_warehouse_id uuid, p_received_quantity numeric, p_accepted_quantity numeric,
  p_rejected_quantity numeric, p_receipt_date date, p_notes text, p_variant_id uuid
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
 v_order public.production_orders%rowtype;
 v_variant_id uuid;
 v_total_cost numeric;
 v_unit_cost numeric;
 v_receipt_id uuid;
 v_movement_id uuid;
 v_scrap_journal_id uuid;
 v_mfg_cost_amount numeric:=0;
 v_mfg_cost_journal_id uuid;
 v_received_before numeric;
 v_accepted_before numeric;
 v_rejected_before numeric;
 v_received_after numeric;
 v_accepted_after numeric;
 v_rejected_after numeric;
 v_remaining numeric;
 v_scrap_cost numeric;
 v_receipt_date date;
begin
 if (select auth.uid()) is null then raise exception 'Authentication required' using errcode='42501'; end if;

 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id)
   or not private.has_permission('inventory.move',v_order.branch_id) then
  raise exception 'You do not have permission to receive production output' using errcode='42501';
 end if;
 if v_order.status<>'ready_to_receive' then
  raise exception 'All planned materials must be fully issued before output receipt' using errcode='22023';
 end if;
 if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_order.branch_id and is_active) then
  raise exception 'Finished goods warehouse is invalid' using errcode='22023';
 end if;

 -- The received colour is independent of the material colour and of the order colour.
 v_variant_id := v_order.variant_id;
 if p_variant_id is not null then
  if not exists (select 1 from public.product_variants pv where pv.id = p_variant_id and pv.product_id = v_order.product_id) then
   raise exception 'The received colour does not belong to the ordered item' using errcode='23514';
  end if;
  v_variant_id := p_variant_id;
 end if;
 if exists (select 1 from public.products p where p.id = v_order.product_id and p.has_colors)
   and v_variant_id is null then
  raise exception 'This item tracks colours: choose the colour of the received output' using errcode='23514';
 end if;

 select coalesce(sum(received_quantity),0),coalesce(sum(accepted_quantity),0),coalesce(sum(rejected_quantity),0)
 into v_received_before,v_accepted_before,v_rejected_before
 from public.production_receipts where production_order_id=p_order_id;
 v_remaining:=v_order.planned_quantity-v_received_before;

 if p_received_quantity is null or p_received_quantity<=0 or p_received_quantity>v_remaining
   or p_accepted_quantity is null or p_accepted_quantity<0
   or p_rejected_quantity is null or p_rejected_quantity<0
   or p_accepted_quantity+p_rejected_quantity<>p_received_quantity then
  raise exception 'Receipt batch must be positive, reconcile accepted/rejected quantities, and not exceed remaining planned output (remaining %)',
    v_remaining using errcode='23514';
 end if;

 select coalesce(sum((issued_quantity-returned_quantity)*unit_cost),0)
 into v_total_cost
 from public.production_order_materials where production_order_id=p_order_id;
 select v_total_cost+coalesce(sum(amount*exchange_rate),0)
 into v_total_cost from public.production_cost_entries where production_order_id=p_order_id;

 select v_total_cost+coalesce(sum(t.quantity*t.unit_cost),0)
 into v_total_cost
 from public.quality_rework_material_transactions t
 join public.production_rework_orders rw on rw.id=t.rework_order_id
 where rw.source_type='production_order' and rw.source_id=p_order_id and t.movement_type='consumed';

 v_total_cost:=v_total_cost+round(coalesce(v_order.planned_quantity,0)*coalesce(v_order.manufacturing_unit_cost,0),4);

 v_unit_cost:=case when v_order.planned_quantity>0
   then round(v_total_cost/v_order.planned_quantity,6) else 0 end;
 v_receipt_date:=coalesce(p_receipt_date,current_date);

 insert into public.production_receipts(
  production_order_id,product_id,variant_id,warehouse_id,receipt_date,
  received_quantity,accepted_quantity,rejected_quantity,created_by,notes,unit_cost
 ) values(
  p_order_id,v_order.product_id,v_variant_id,p_warehouse_id,v_receipt_date,
  p_received_quantity,p_accepted_quantity,p_rejected_quantity,(select auth.uid()),p_notes,v_unit_cost
 ) returning id into v_receipt_id;

 if p_accepted_quantity>0 then
  insert into public.stock_movements(
   organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
   quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,
   production_order_id,production_receipt_id
  )
  select v_order.organization_id,v_order.branch_id,p_warehouse_id,v_order.product_id,v_variant_id,
   v_receipt_date::timestamptz,'production_receipt',p_accepted_quantity,0,v_unit_cost,(select auth.uid()),
   p_accepted_quantity,p.base_unit,1,p_order_id,v_receipt_id
  from public.products p where p.id=v_order.product_id
  returning id into v_movement_id;

  update public.production_receipts set stock_movement_id=v_movement_id where id=v_receipt_id;
 end if;

 if p_rejected_quantity>0 then
  v_scrap_cost:=round(p_rejected_quantity*v_unit_cost,4);
  if v_scrap_cost>0 then
   v_scrap_journal_id:=private.create_manufacturing_journal(
    v_order.organization_id,v_order.branch_id,v_receipt_date,
    'Rejected production output / '||v_order.order_number,
    '7300','1310',v_scrap_cost
   );
   update public.production_receipts set scrap_journal_id=v_scrap_journal_id where id=v_receipt_id;
  end if;
 end if;

 v_mfg_cost_amount:=round(coalesce(p_received_quantity,0)*coalesce(v_order.manufacturing_unit_cost,0),4);
 if v_mfg_cost_amount>0 then
  v_mfg_cost_journal_id:=private.create_manufacturing_journal(
   v_order.organization_id,v_order.branch_id,v_receipt_date,
   'Manufacturing piece cost accrual / '||v_order.order_number,
   '1310','2210',v_mfg_cost_amount
  );
  update public.production_receipts set manufacturing_cost_journal_id=v_mfg_cost_journal_id where id=v_receipt_id;
 end if;

 v_received_after:=v_received_before+p_received_quantity;
 v_accepted_after:=v_accepted_before+p_accepted_quantity;
 v_rejected_after:=v_rejected_before+p_rejected_quantity;

 update public.production_orders
 set produced_quantity=v_accepted_after,
     rejected_quantity=v_rejected_after,
     status=case when v_received_after=v_order.planned_quantity then 'completed' else 'ready_to_receive' end
 where id=p_order_id;

 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_order.organization_id,v_order.branch_id,(select auth.uid()),
  case when v_received_after=v_order.planned_quantity then 'production_order.completed' else 'production_order.partial_receipt' end,
  'production_orders',p_order_id,
  jsonb_build_object('received_quantity',v_received_before,'accepted_quantity',v_accepted_before,'rejected_quantity',v_rejected_before),
  jsonb_build_object('receipt_id',v_receipt_id,'batch_received',p_received_quantity,'batch_accepted',p_accepted_quantity,
   'batch_rejected',p_rejected_quantity,'cumulative_received',v_received_after,'cumulative_accepted',v_accepted_after,
   'cumulative_rejected',v_rejected_after,'unit_cost',v_unit_cost,'scrap_journal_id',v_scrap_journal_id,
   'manufacturing_unit_cost',coalesce(v_order.manufacturing_unit_cost,0),
   'manufacturing_cost_amount',v_mfg_cost_amount,'manufacturing_cost_journal_id',v_mfg_cost_journal_id,
   'variant_id',v_variant_id)
 );
 return v_receipt_id;
end
$function$;

-- The seven-argument form stays in place: existing callers, tests and contract checks keep it,
-- and it simply means "receive under the order colour".
create or replace function private.receive_production_output_impl(
  p_order_id uuid, p_warehouse_id uuid, p_received_quantity numeric, p_accepted_quantity numeric,
  p_rejected_quantity numeric, p_receipt_date date, p_notes text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  return private.receive_production_output_impl(p_order_id, p_warehouse_id, p_received_quantity,
    p_accepted_quantity, p_rejected_quantity, p_receipt_date, p_notes, null::uuid);
end $$;

create or replace function public.receive_production_output(
  p_order_id uuid, p_warehouse_id uuid, p_received_quantity numeric, p_accepted_quantity numeric,
  p_rejected_quantity numeric, p_receipt_date date, p_notes text, p_variant_id uuid
) returns uuid
language plpgsql
set search_path = ''
as $function$
DECLARE qid uuid; rid uuid;
BEGIN
  qid:=private.quality_inspection_for_receipt('production_order',p_order_id,p_received_quantity,p_accepted_quantity,p_rejected_quantity);
  rid:=private.receive_production_output_impl(p_order_id,p_warehouse_id,p_received_quantity,p_accepted_quantity,p_rejected_quantity,p_receipt_date,p_notes,p_variant_id);
  PERFORM private.link_quality_receipt_impl(qid,'production_order',p_order_id,rid,p_received_quantity,p_accepted_quantity,p_rejected_quantity);
  RETURN rid;
END;
$function$;

create or replace function public.receive_production_output(
  p_order_id uuid, p_warehouse_id uuid, p_received_quantity numeric, p_accepted_quantity numeric,
  p_rejected_quantity numeric, p_receipt_date date, p_notes text default null
) returns uuid
language plpgsql
set search_path = ''
as $function$
DECLARE qid uuid; rid uuid;
BEGIN
  qid:=private.quality_inspection_for_receipt('production_order',p_order_id,p_received_quantity,p_accepted_quantity,p_rejected_quantity);
  rid:=private.receive_production_output_impl(p_order_id,p_warehouse_id,p_received_quantity,p_accepted_quantity,p_rejected_quantity,p_receipt_date,p_notes,null::uuid);
  PERFORM private.link_quality_receipt_impl(qid,'production_order',p_order_id,rid,p_received_quantity,p_accepted_quantity,p_rejected_quantity);
  RETURN rid;
END;
$function$;

revoke all on function private.receive_production_output_impl(uuid,uuid,numeric,numeric,numeric,date,text,uuid) from public, anon;
revoke all on function public.receive_production_output(uuid,uuid,numeric,numeric,numeric,date,text,uuid) from public, anon;
revoke all on function private.receive_production_output_impl(uuid,uuid,numeric,numeric,numeric,date,text) from public, anon;
revoke all on function public.receive_production_output(uuid,uuid,numeric,numeric,numeric,date,text) from public, anon;
grant execute on function private.receive_production_output_impl(uuid,uuid,numeric,numeric,numeric,date,text,uuid) to authenticated;
grant execute on function public.receive_production_output(uuid,uuid,numeric,numeric,numeric,date,text,uuid) to authenticated;
grant execute on function private.receive_production_output_impl(uuid,uuid,numeric,numeric,numeric,date,text) to authenticated;
grant execute on function public.receive_production_output(uuid,uuid,numeric,numeric,numeric,date,text) to authenticated;

-- ------------------------------------------------------------- received / issued per colour
create or replace view public.stock_balances_by_color
with (security_invoker = true, security_barrier = true) as
select
  organization_id,
  branch_id,
  warehouse_id,
  product_id,
  color_id,
  color_name_ar,
  color_name_en,
  hex_code,
  color_source,
  sum(quantity_in - quantity_out) as quantity,
  count(*)::integer as movement_count,
  max(movement_date) as last_movement_date,
  sum(quantity_in) as quantity_in,
  sum(quantity_out) as quantity_out
from (
  select
    sm.organization_id,
    sm.branch_id,
    sm.warehouse_id,
    sm.product_id,
    sm.quantity_in,
    sm.quantity_out,
    sm.movement_date,
    pv.color_id,
    coalesce(c.name_ar, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_ar,
    coalesce(c.name_en, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_en,
    c.hex_code,
    case
      when pv.color_id is not null then 'catalog'
      when nullif(btrim(coalesce(pv.color_code, '')), '') is not null then 'legacy_text'
      else 'unclassified'
    end as color_source
  from public.stock_movements sm
  left join public.product_variants pv on pv.id = sm.variant_id
  left join public.colors c on c.id = pv.color_id
) grouped
group by organization_id, branch_id, warehouse_id, product_id, color_id,
  color_name_ar, color_name_en, hex_code, color_source;

revoke all on public.stock_balances_by_color from public, anon;
grant select on public.stock_balances_by_color to authenticated;
