-- Allow internal production output to be received in multiple reconciled batches.
-- Accepted output is capitalized at total production cost / planned quantity.
-- Rejected output is expensed to manufacturing waste (7300), clearing the matching WIP cost.

alter table public.production_orders
  add column if not exists rejected_quantity numeric(20,4) not null default 0;

alter table public.production_receipts
  add column if not exists scrap_journal_id uuid references public.journals(id);

alter table public.stock_movements
  add column if not exists production_receipt_id uuid references public.production_receipts(id) on delete restrict;

create unique index if not exists stock_movements_production_receipt_id_uidx
  on public.stock_movements(production_receipt_id) where production_receipt_id is not null;

alter table public.production_orders
  drop constraint if exists production_orders_output_reconciliation_check;
alter table public.production_orders
  add constraint production_orders_output_reconciliation_check
  check (produced_quantity >= 0 and rejected_quantity >= 0
    and produced_quantity + rejected_quantity <= planned_quantity);

create or replace function private.post_manufacturing_stock_movement()
returns trigger
language plpgsql
security definer
set search_path to 'public','private','pg_temp'
as $function$
declare
  v_order public.production_orders%rowtype;
  v_job public.subcontract_jobs%rowtype;
  v_product public.products%rowtype;
  v_amount numeric;
  v_inventory_code text;
  v_debit text;
  v_credit text;
  v_description text;
  v_journal uuid;
begin
  if new.movement_type not in (
    'production_issue','production_return','production_receipt',
    'subcontract_sent','subcontract_return','subcontract_receipt'
  ) then
    return new;
  end if;

  if new.production_order_id is not null then
    select * into v_order from public.production_orders where id=new.production_order_id;
    if not found then raise exception 'Production order linked to stock movement is missing'; end if;
    if not private.has_permission('production.manage',v_order.branch_id) then
      raise exception 'Production permission is required' using errcode='42501';
    end if;
  elsif new.subcontract_job_id is not null then
    select * into v_job from public.subcontract_jobs where id=new.subcontract_job_id;
    if not found then raise exception 'Subcontract job linked to stock movement is missing'; end if;
    if not private.has_permission('subcontracting.manage',v_job.branch_id) then
      raise exception 'Subcontract permission is required' using errcode='42501';
    end if;
  else
    raise exception 'Manufacturing stock movement requires a source order';
  end if;

  if new.movement_type='production_receipt' then
    if new.production_receipt_id is null or not exists(
      select 1 from public.production_receipts r
      where r.id=new.production_receipt_id
        and r.production_order_id=new.production_order_id
        and r.product_id=new.product_id
        and r.variant_id is not distinct from new.variant_id
    ) then
      raise exception 'Production receipt stock movement must reference its exact receipt batch';
    end if;
  end if;

  if new.movement_type='subcontract_receipt' and new.subcontract_job_receipt_id is null then
    raise exception 'Subcontract receipt stock movement must reference its exact receipt batch';
  end if;

  select * into v_product from public.products where id=new.product_id;
  v_inventory_code:=case v_product.product_kind
    when 'finished_good' then '1320'
    when 'purchased_good' then '1330'
    else '1300'
  end;
  v_amount:=round((new.quantity_in+new.quantity_out)*new.unit_cost,4);

  if new.movement_type in ('production_issue','subcontract_sent') then
    v_debit:='1310';v_credit:=v_inventory_code;
  elsif new.movement_type in ('production_return','subcontract_return') then
    v_debit:=v_inventory_code;v_credit:='1310';
  else
    v_debit:='1320';v_credit:='1310';
  end if;

  v_description:=case new.movement_type
    when 'production_issue' then 'Production material issue'
    when 'production_return' then 'Production material return'
    when 'production_receipt' then 'Finished production receipt'
    when 'subcontract_sent' then 'Subcontract material dispatch'
    when 'subcontract_return' then 'Subcontract material return'
    else 'Subcontract finished goods receipt'
  end;

  v_journal:=private.create_manufacturing_journal(
    new.organization_id,new.branch_id,new.movement_date::date,
    v_description||' / '||coalesce(v_order.order_number,v_job.job_number),
    v_debit,v_credit,v_amount
  );
  new.journal_id:=v_journal;
  update public.stock_movements set journal_id=v_journal where id=new.id;

  if new.production_order_id is not null and new.movement_type='production_receipt' then
    update public.production_receipts set journal_id=v_journal
    where id=new.production_receipt_id;
  elsif new.subcontract_job_id is not null and new.movement_type='subcontract_receipt' then
    update public.subcontract_job_receipts set journal_id=v_journal
    where id=new.subcontract_job_receipt_id;
  end if;

  if new.production_order_id is not null then
    insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
    values(new.organization_id,new.branch_id,auth.uid(),'manufacturing.stock_journal_posted',
      'stock_movements',new.id,jsonb_build_object('journal_id',v_journal,'amount',v_amount,
        'production_receipt_id',new.production_receipt_id));
  else
    insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
    values(new.organization_id,new.branch_id,auth.uid(),'subcontract.stock_journal_posted',
      'stock_movements',new.id,jsonb_build_object(
        'journal_id',v_journal,'amount',v_amount,
        'subcontract_job_receipt_id',new.subcontract_job_receipt_id
      ));
  end if;
  return new;
end
$function$;

create or replace function private.receive_production_output_impl(
 p_order_id uuid,p_warehouse_id uuid,p_received_quantity numeric,p_accepted_quantity numeric,
 p_rejected_quantity numeric,p_receipt_date date,p_notes text
) returns uuid
language plpgsql
security definer
set search_path to 'public','private','pg_temp'
as $function$
declare
 v_order public.production_orders%rowtype;
 v_total_cost numeric;
 v_unit_cost numeric;
 v_receipt_id uuid;
 v_movement_id uuid;
 v_scrap_journal_id uuid;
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
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;

 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id)
   or not private.has_permission('inventory.move',v_order.branch_id) then
  raise exception 'You do not have permission to receive production output' using errcode='42501';
 end if;
 if v_order.status<>'ready_to_receive' then
  raise exception 'All issued materials must be reconciled before output receipt' using errcode='22023';
 end if;
 if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_order.branch_id and is_active) then
  raise exception 'Finished goods warehouse is invalid' using errcode='22023';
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

 select coalesce(sum((consumed_quantity+waste_quantity)*unit_cost),0)
 into v_total_cost
 from public.production_order_materials where production_order_id=p_order_id;
 select v_total_cost+coalesce(sum(amount*exchange_rate),0)
 into v_total_cost from public.production_cost_entries where production_order_id=p_order_id;

 -- Allocate the full order cost across planned units. Rejected units are expensed
 -- separately so partial batches never capitalize the full order cost twice.
 v_unit_cost:=case when v_order.planned_quantity>0
   then round(v_total_cost/v_order.planned_quantity,6) else 0 end;
 v_receipt_date:=coalesce(p_receipt_date,current_date);

 insert into public.production_receipts(
  production_order_id,product_id,variant_id,warehouse_id,receipt_date,
  received_quantity,accepted_quantity,rejected_quantity,created_by,notes,unit_cost
 ) values(
  p_order_id,v_order.product_id,v_order.variant_id,p_warehouse_id,v_receipt_date,
  p_received_quantity,p_accepted_quantity,p_rejected_quantity,auth.uid(),p_notes,v_unit_cost
 ) returning id into v_receipt_id;

 if p_accepted_quantity>0 then
  insert into public.stock_movements(
   organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
   quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,
   production_order_id,production_receipt_id
  )
  select v_order.organization_id,v_order.branch_id,p_warehouse_id,v_order.product_id,v_order.variant_id,
   v_receipt_date::timestamptz,'production_receipt',p_accepted_quantity,0,v_unit_cost,auth.uid(),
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

 v_received_after:=v_received_before+p_received_quantity;
 v_accepted_after:=v_accepted_before+p_accepted_quantity;
 v_rejected_after:=v_rejected_before+p_rejected_quantity;

 update public.production_orders
 set produced_quantity=v_accepted_after,
     rejected_quantity=v_rejected_after,
     status=case when v_received_after=v_order.planned_quantity then 'completed' else 'ready_to_receive' end
 where id=p_order_id;

 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),
  case when v_received_after=v_order.planned_quantity then 'production_order.completed' else 'production_order.partial_receipt' end,
  'production_orders',p_order_id,
  jsonb_build_object('received_quantity',v_received_before,'accepted_quantity',v_accepted_before,'rejected_quantity',v_rejected_before),
  jsonb_build_object('receipt_id',v_receipt_id,'batch_received',p_received_quantity,'batch_accepted',p_accepted_quantity,
   'batch_rejected',p_rejected_quantity,'cumulative_received',v_received_after,'cumulative_accepted',v_accepted_after,
   'cumulative_rejected',v_rejected_after,'unit_cost',v_unit_cost,'scrap_journal_id',v_scrap_journal_id)
 );
 return v_receipt_id;
end
$function$;
