-- FIX (accounting audit ACC-H08, management decision 2026-12-13): quality
-- rework materials recorded as 'consumed' or 'waste' never left WIP (1310):
-- the values stayed capitalized in 1310 forever, overstating WIP and
-- understating finished-goods cost / scrap.
--  * 'waste' now posts 7300/1310 immediately when recorded (the recorder
--    already holds quality.rework.manage, which the 8-arg rework journal
--    path requires).
--  * 'consumed' value is added to the receipt cost numerator (internal
--    and subcontract receipts), so it reaches 1320 through the accepted
--    receipt journal and to 7300 through rejected units at the same unit
--    cost -- exactly like original order materials. The value is already
--    in 1310 from the issue movement, so no extra journal is posted.
-- Bodies copied from their latest definitions (20261208033000,
-- 20261204211853, 20261204203652) with the marked additions.

create or replace function private.record_quality_rework_materials_impl(p_rework_order_id uuid,p_lines jsonb)
returns void
language plpgsql
security definer
set search_path=public,private,pg_temp
as $$
declare
 rw public.production_rework_orders%rowtype;
 ln jsonb;
 v_ref text;v_type text;v_product uuid;v_variant uuid;v_qty numeric;v_wh uuid;v_unit text;
 v_cost numeric;v_available numeric;v_issued numeric;v_used numeric;v_movement uuid;
 v_existing public.quality_rework_material_transactions%rowtype;v_movement_type text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then
  raise exception 'At least one rework material line is required' using errcode='22023';
 end if;
 select * into rw from public.production_rework_orders where id=p_rework_order_id for update;
 if not found then raise exception 'Rework order not found' using errcode='P0002'; end if;
 if not private.has_permission('quality.rework.manage',rw.branch_id) then
  raise exception 'Permission denied' using errcode='42501';
 end if;
 if rw.status not in ('open','in_progress') then raise exception 'Rework order is not open for material transactions' using errcode='22023'; end if;

 for ln in select value from jsonb_array_elements(p_lines) loop
  v_ref:=nullif(trim(ln->>'reference_code'),'');v_type:=ln->>'movement_type';
  v_product:=nullif(ln->>'product_id','')::uuid;v_variant:=nullif(ln->>'variant_id','')::uuid;
  v_qty:=nullif(ln->>'quantity','')::numeric;v_wh:=nullif(ln->>'warehouse_id','')::uuid;
  if v_ref is null or length(v_ref)>100 or v_type is null or v_type not in ('issued','returned','consumed','waste')
    or v_product is null or v_qty is null or v_qty<=0 then
   raise exception 'Rework material line is invalid' using errcode='22023';
  end if;
  select * into v_existing from public.quality_rework_material_transactions
  where rework_order_id=rw.id and reference_code=v_ref;
  if found then
   if v_existing.movement_type<>v_type or v_existing.product_id<>v_product
    or v_existing.variant_id is distinct from v_variant or v_existing.quantity<>v_qty
    or v_existing.warehouse_id is distinct from v_wh then
    raise exception 'Rework material reference was already used with different values' using errcode='23505';
   end if;
   continue;
  end if;
  select base_unit into v_unit from public.products
  where id=v_product and organization_id=rw.organization_id and is_active;
  if not found then raise exception 'Rework material product is inactive or outside the organization' using errcode='23503'; end if;
  if v_variant is not null and not exists(select 1 from public.product_variants where id=v_variant and product_id=v_product) then
   raise exception 'Rework material variant does not belong to the product' using errcode='23503';
  end if;

  if v_type='issued' then
   if v_wh is null or not exists(select 1 from public.warehouses where id=v_wh and branch_id=rw.branch_id and is_active) then
    raise exception 'A valid issue warehouse is required' using errcode='22023';
   end if;
   perform pg_advisory_xact_lock(hashtextextended(v_wh::text||':'||v_product::text||':'||coalesce(v_variant::text,''),0));
   select coalesce(sum(quantity_in-quantity_out),0) into v_available
   from public.stock_movements
   where warehouse_id=v_wh and product_id=v_product and variant_id is not distinct from v_variant;
   if v_available<v_qty then
    raise exception 'Insufficient stock for rework material: available %, required %',v_available,v_qty using errcode='23514';
   end if;
   select case when coalesce(sum(quantity_in-quantity_out),0)>0
     then greatest(0,sum((quantity_in-quantity_out)*unit_cost)/sum(quantity_in-quantity_out)) else 0 end
   into v_cost
   from public.stock_movements
   where warehouse_id=v_wh and product_id=v_product and variant_id is not distinct from v_variant;
   v_movement_type:=case when rw.source_type='production_order' then 'production_issue' else 'subcontract_sent' end;
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,
    production_order_id,subcontract_job_id,production_rework_order_id)
   values(rw.organization_id,rw.branch_id,v_wh,v_product,v_variant,now(),v_movement_type,0,v_qty,v_cost,auth.uid(),
    v_qty,v_unit,1,case when rw.source_type='production_order' then rw.source_id end,
    case when rw.source_type='subcontract_job' then rw.source_id end,rw.id)
   returning id into v_movement;
  elsif v_type='returned' then
   if v_wh is null or not exists(select 1 from public.warehouses where id=v_wh and branch_id=rw.branch_id and is_active) then
    raise exception 'A valid return warehouse is required' using errcode='22023';
   end if;
   select coalesce(sum(quantity),0),case when coalesce(sum(quantity),0)>0 then sum(quantity*unit_cost)/sum(quantity) else 0 end
   into v_issued,v_cost
   from public.quality_rework_material_transactions
   where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant and movement_type='issued';
   select coalesce(sum(quantity),0) into v_used
   from public.quality_rework_material_transactions
   where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant
     and movement_type in ('returned','consumed','waste');
   if v_issued-v_used<v_qty then raise exception 'Rework return exceeds the unaccounted issued balance' using errcode='23514'; end if;
   v_movement_type:=case when rw.source_type='production_order' then 'production_return' else 'subcontract_return' end;
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,
    production_order_id,subcontract_job_id,production_rework_order_id)
   values(rw.organization_id,rw.branch_id,v_wh,v_product,v_variant,now(),v_movement_type,v_qty,0,v_cost,auth.uid(),
    v_qty,v_unit,1,case when rw.source_type='production_order' then rw.source_id end,
    case when rw.source_type='subcontract_job' then rw.source_id end,rw.id)
   returning id into v_movement;
  else
   select coalesce(sum(quantity),0) into v_issued
   from public.quality_rework_material_transactions
   where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant and movement_type='issued';
   select coalesce(sum(quantity),0) into v_used
   from public.quality_rework_material_transactions
   where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant
     and movement_type in ('returned','consumed','waste');
   if v_issued-v_used<v_qty then raise exception 'Rework material usage exceeds the issued balance' using errcode='23514'; end if;
   select coalesce(sum(quantity*unit_cost)/nullif(sum(quantity),0),0) into v_cost
   from public.quality_rework_material_transactions
   where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant and movement_type='issued';
   v_movement:=null;v_wh:=null;
    -- Added (ACC-H08): waste leaves WIP to manufacturing scrap (7300)
    -- as soon as it is recorded. 'consumed' stays in 1310 and reaches
    -- finished goods through the receipt unit cost (see below).
    if v_type='waste' and v_cost>0 then
     perform private.create_manufacturing_journal(rw.organization_id,rw.branch_id,current_date,'Rework waste materials','7300','1310',round(v_qty*v_cost,4),rw.id);
    end if;
  end if;

  insert into public.quality_rework_material_transactions(
    rework_order_id,reference_code,movement_type,product_id,variant_id,quantity,unit_code,unit_cost,
    warehouse_id,stock_movement_id,transaction_date,notes,created_by
  ) values(rw.id,v_ref,v_type,v_product,v_variant,v_qty,v_unit,coalesce(v_cost,0),v_wh,v_movement,
    current_date,nullif(ln->>'notes',''),auth.uid());
 end loop;

 update public.production_rework_orders set status='in_progress' where id=rw.id and status='open';
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(rw.organization_id,rw.branch_id,auth.uid(),'quality.rework.materials_recorded','production_rework_orders',rw.id,
  jsonb_build_object('line_count',jsonb_array_length(p_lines)));
end;
$$;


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

  -- Added (ACC-H08): rework materials consumed on this order are part of
  -- product cost (already capitalized in 1310 at issue).
  select v_total_cost+coalesce(sum(t.quantity*t.unit_cost),0)
  into v_total_cost
  from public.quality_rework_material_transactions t
  join public.production_rework_orders rw on rw.id=t.rework_order_id
  where rw.source_type='production_order' and rw.source_id=p_order_id and t.movement_type='consumed';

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

  -- Added (ACC-H08): rework materials consumed on this job are part of
  -- product cost (already capitalized in 1310 at issue).
  select v_total_cost+coalesce(sum(t.quantity*t.unit_cost),0)
  into v_total_cost
  from public.quality_rework_material_transactions t
  join public.production_rework_orders rw on rw.id=t.rework_order_id
  where rw.source_type='subcontract_job' and rw.source_id=p_job_id and t.movement_type='consumed';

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