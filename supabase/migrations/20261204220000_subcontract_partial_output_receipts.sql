-- Support multiple final-output receipt batches for a subcontract job.
-- Each batch allocates planned job cost between accepted stock and rejected production waste.

alter table public.stock_movements
  add column if not exists subcontract_job_receipt_id uuid
  references public.subcontract_job_receipts(id) on delete restrict;

create unique index if not exists stock_movements_subcontract_job_receipt_id_uidx
  on public.stock_movements(subcontract_job_receipt_id)
  where subcontract_job_receipt_id is not null;

alter table public.subcontract_job_receipts
  add column if not exists waste_journal_id uuid references public.journals(id);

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
    where production_order_id=new.production_order_id;
  elsif new.subcontract_job_id is not null and new.movement_type='subcontract_receipt' then
    update public.subcontract_job_receipts set journal_id=v_journal
    where id=new.subcontract_job_receipt_id;
  end if;

  if new.production_order_id is not null then
    insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
    values(new.organization_id,new.branch_id,auth.uid(),'manufacturing.stock_journal_posted',
      'stock_movements',new.id,jsonb_build_object('journal_id',v_journal,'amount',v_amount));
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

create or replace function private.receive_subcontract_output_impl(
  p_job_id uuid,
  p_warehouse_id uuid,
  p_received_quantity numeric,
  p_accepted_quantity numeric,
  p_rejected_quantity numeric,
  p_receipt_date date,
  p_notes text
) returns uuid
language plpgsql
security definer
set search_path to 'public','private','pg_temp'
as $function$
declare
  v_job public.subcontract_jobs%rowtype;
  v_total_cost numeric:=0;
  v_unit_cost numeric:=0;
  v_receipt_id uuid;
  v_movement_id uuid;
  v_waste_journal_id uuid;
  v_already_received numeric:=0;
  v_already_accepted numeric:=0;
  v_already_rejected numeric:=0;
  v_total_received numeric:=0;
  v_total_accepted numeric:=0;
  v_total_rejected numeric:=0;
  v_final_status text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  select * into v_job
  from public.subcontract_jobs
  where id=p_job_id
  for update;

  if not found then
    raise exception 'Subcontract job not found' using errcode='P0002';
  end if;

  if not private.has_permission('subcontracting.manage',v_job.branch_id)
     or not private.has_permission('inventory.move',v_job.branch_id) then
    raise exception 'You do not have permission to receive subcontract output' using errcode='42501';
  end if;

  if v_job.status<>'ready_to_receive' then
    raise exception 'All dispatched materials must be reconciled before receipt' using errcode='22023';
  end if;

  if exists(
    select 1 from public.production_operations
    where subcontract_job_id=p_job_id
      and operation_type='external'
      and status<>'completed'
  ) then
    raise exception 'Complete all external operation stages before receiving final subcontract output' using errcode='22023';
  end if;

  if not exists(
    select 1 from public.warehouses
    where id=p_warehouse_id and branch_id=v_job.branch_id and is_active
  ) then
    raise exception 'Finished goods warehouse is invalid' using errcode='22023';
  end if;

  if p_received_quantity is null or p_received_quantity<=0
     or p_accepted_quantity is null or p_rejected_quantity is null
     or p_accepted_quantity<0 or p_rejected_quantity<0
     or p_accepted_quantity+p_rejected_quantity<>p_received_quantity then
    raise exception 'Receipt batch must reconcile its positive received quantity into accepted and rejected quantities' using errcode='23514';
  end if;

  select
    coalesce(sum(received_quantity),0),
    coalesce(sum(accepted_quantity),0),
    coalesce(sum(rejected_quantity),0)
  into v_already_received,v_already_accepted,v_already_rejected
  from public.subcontract_job_receipts
  where subcontract_job_id=p_job_id;

  if v_already_received+p_received_quantity>v_job.planned_quantity then
    raise exception 'Receipt batch exceeds the remaining planned subcontract quantity (remaining %, requested %)',
      v_job.planned_quantity-v_already_received,p_received_quantity using errcode='23514';
  end if;

  select coalesce(sum((consumed_quantity+waste_quantity)*unit_cost),0)
  into v_total_cost
  from public.subcontract_job_materials
  where subcontract_job_id=p_job_id;

  select v_total_cost+coalesce(sum(amount*exchange_rate),0)
  into v_total_cost
  from public.subcontract_job_costs
  where subcontract_job_id=p_job_id;

  -- Allocate the complete subcontract cost across the planned physical output.
  -- Accepted output becomes inventory; rejected output is expensed as manufacturing waste.
  v_unit_cost:=round(v_total_cost/v_job.planned_quantity,4);

  insert into public.subcontract_job_receipts(
    subcontract_job_id,product_id,warehouse_id,receipt_date,
    received_quantity,accepted_quantity,rejected_quantity,unit_cost,notes,received_by
  ) values(
    p_job_id,v_job.product_id,p_warehouse_id,coalesce(p_receipt_date,current_date),
    p_received_quantity,p_accepted_quantity,p_rejected_quantity,v_unit_cost,p_notes,auth.uid()
  ) returning id into v_receipt_id;

  if p_accepted_quantity>0 then
    insert into public.stock_movements(
      organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,
      conversion_to_base,subcontract_job_id,subcontract_job_receipt_id
    )
    select
      v_job.organization_id,v_job.branch_id,p_warehouse_id,v_job.product_id,
      coalesce(p_receipt_date,current_date)::timestamptz,'subcontract_receipt',
      p_accepted_quantity,0,v_unit_cost,auth.uid(),p_accepted_quantity,p.base_unit,
      1,p_job_id,v_receipt_id
    from public.products p
    where p.id=v_job.product_id
    returning id into v_movement_id;

    update public.subcontract_job_receipts
    set stock_movement_id=v_movement_id
    where id=v_receipt_id;
  end if;

  if p_rejected_quantity>0 and v_unit_cost>0 then
    v_waste_journal_id:=private.create_manufacturing_journal(
      v_job.organization_id,v_job.branch_id,coalesce(p_receipt_date,current_date),
      'Subcontract rejected output / '||v_job.job_number,
      '7300','1310',round(p_rejected_quantity*v_unit_cost,4)
    );
    update public.subcontract_job_receipts
    set waste_journal_id=v_waste_journal_id
    where id=v_receipt_id;
  end if;

  v_total_received:=v_already_received+p_received_quantity;
  v_total_accepted:=v_already_accepted+p_accepted_quantity;
  v_total_rejected:=v_already_rejected+p_rejected_quantity;
  v_final_status:=case when v_total_received>=v_job.planned_quantity then 'completed' else 'ready_to_receive' end;

  update public.subcontract_jobs
  set received_quantity=v_total_accepted,
      status=v_final_status
  where id=p_job_id;

  insert into public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data
  ) values(
    v_job.organization_id,v_job.branch_id,auth.uid(),
    case when v_final_status='completed' then 'subcontract_job.completed' else 'subcontract_job.output_received_partial' end,
    'subcontract_jobs',p_job_id,
    jsonb_build_object(
      'status','ready_to_receive',
      'received_quantity',v_already_received,
      'accepted_quantity',v_already_accepted,
      'rejected_quantity',v_already_rejected
    ),
    jsonb_build_object(
      'status',v_final_status,
      'receipt_id',v_receipt_id,
      'received_quantity',v_total_received,
      'accepted_quantity',v_total_accepted,
      'rejected_quantity',v_total_rejected,
      'unit_cost',v_unit_cost,
      'stock_movement_id',v_movement_id,
      'waste_journal_id',v_waste_journal_id
    )
  );

  return v_receipt_id;
end
$function$;
