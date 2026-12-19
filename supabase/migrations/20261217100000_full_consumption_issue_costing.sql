-- Full-consumption / full-issue costing for internal production and subcontracting.
--
-- Business rule: materials issued to a production order (or dispatched to a
-- subcontractor) are fully consumed by the manufacturing process. No separate
-- consumption/waste recording is required; the issued/sent quantity minus any
-- legacy returns is capitalized into the order/job cost on receipt.
--
-- Changes:
-- 1) receive_production_output_impl  : cost numerator (consumed+waste) -> (issued-returned)
-- 2) receive_subcontract_output_impl : cost numerator (consumed+waste) -> (sent-returned)
-- 3) issue_production_materials_impl / issue_production_materials_selected_impl :
--    auto-transition to ready_to_receive once every material line is fully issued
-- 4) dispatch_subcontract_materials_impl : weighted-average unit_cost across dispatch
--    batches + auto-transition to ready_to_receive once every line is fully sent
-- 5) edit_production_order_materials_impl / edit_subcontract_job_materials_impl :
--    completion checks planned>issued/sent only; removal blocked only when issued/sent>0
-- 6) Legacy record_*_material_usage_impl : completion condition updated to full-issue
--    semantics so existing API callers cannot strand orders/jobs.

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
  raise exception 'All planned materials must be fully issued before output receipt' using errcode='22023';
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

 -- Cost only material consumed into output; returns and recorded waste are excluded.
 -- Legacy rows with no usage detail retain issued-minus-returned costing.
 select coalesce(sum(greatest(issued_quantity-returned_quantity-waste_quantity,0)*unit_cost),0)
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
    raise exception 'All planned materials must be fully dispatched before receipt' using errcode='22023';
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

  -- Full-dispatch costing: everything dispatched (net of legacy returns) is consumed.
  select coalesce(sum((sent_quantity-returned_quantity)*unit_cost),0)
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

-- issue_production_materials_impl: after issuing, auto-advance to ready_to_receive
-- when every planned material line is fully issued; otherwise stay in_progress.
create or replace function private.issue_production_materials_impl(p_order_id uuid,p_warehouse_id uuid)
returns void language plpgsql security definer set search_path='' as $function$
declare v_order public.production_orders%rowtype;v_mat public.production_order_materials%rowtype;v_qty numeric;v_available numeric;v_cost numeric;
 v_movement_id uuid;v_key text;v_factor numeric;v_source_unit text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id) or not private.has_permission('inventory.move',v_order.branch_id) then
  raise exception 'You do not have permission to issue production materials' using errcode='42501'; end if;
 if v_order.status not in ('released','in_progress') then raise exception 'Production order is not ready for material issue' using errcode='22023'; end if;
 if not exists(select 1 from public.warehouses w where w.id=p_warehouse_id and w.branch_id=v_order.branch_id and w.is_active) then
  raise exception 'Issue warehouse is invalid for this branch' using errcode='22023'; end if;
 for v_mat in select * from public.production_order_materials where production_order_id=p_order_id and issued_quantity<planned_quantity for update loop
  v_qty:=v_mat.planned_quantity-v_mat.issued_quantity;v_factor:=coalesce(v_mat.conversion_to_base,1);v_source_unit:=coalesce(v_mat.source_unit_code,v_mat.unit_code);
  if v_factor<=0 then raise exception 'Production material conversion must be positive' using errcode='23514'; end if;
  v_key:=p_warehouse_id::text||':'||v_mat.material_product_id::text||':'||coalesce(v_mat.variant_id::text,'');
  perform pg_advisory_xact_lock(hashtextextended(v_key,0));
  select coalesce(sum(quantity_in-quantity_out),0) into v_available from public.stock_movements
   where warehouse_id=p_warehouse_id and product_id=v_mat.material_product_id and variant_id is not distinct from v_mat.variant_id;
  if v_available<v_qty then raise exception 'Insufficient stock for production material %: available %, required %',v_mat.material_product_id,v_available,v_qty using errcode='23514'; end if;
  v_cost:=private.fifo_unit_cost(p_warehouse_id,v_mat.material_product_id,v_mat.variant_id,v_qty);
  insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
   quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,production_order_id,production_order_material_id)
  values(v_order.organization_id,v_order.branch_id,p_warehouse_id,v_mat.material_product_id,v_mat.variant_id,now(),'production_issue',
   0,v_qty,v_cost,auth.uid(),v_qty/v_factor,v_source_unit,v_factor,p_order_id,v_mat.id) returning id into v_movement_id;
  insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,
   quantity,unit_code,entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
  values(p_order_id,v_mat.id,'issued',v_mat.material_product_id,v_mat.variant_id,v_qty,v_mat.unit_code,v_qty/v_factor,v_source_unit,v_factor,
   v_cost,p_warehouse_id,v_movement_id,current_date,auth.uid());
  update public.production_order_materials set issued_quantity=issued_quantity+v_qty,
   unit_cost=case when issued_quantity+v_qty>0 then (issued_quantity*unit_cost+v_qty*v_cost)/(issued_quantity+v_qty) else v_cost end
   where id=v_mat.id;
 end loop;
 -- Full issue completes the order; otherwise it stays in_progress.
 if not exists(select 1 from public.production_order_materials where production_order_id=p_order_id and planned_quantity>issued_quantity) then
  update public.production_orders set status='ready_to_receive' where id=p_order_id;
 else
  update public.production_orders set status='in_progress' where id=p_order_id;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),'production_materials.issued','production_orders',p_order_id,
 jsonb_build_object('warehouse_id',p_warehouse_id));
end $function$;

create or replace function private.issue_production_materials_selected_impl(p_order_id uuid,p_warehouse_id uuid,p_lines jsonb)
returns void language plpgsql security definer set search_path='' as $function$
declare v_order public.production_orders%rowtype;v_mat public.production_order_materials%rowtype;v_line jsonb;
 v_qty numeric;v_available numeric;v_cost numeric;v_movement_id uuid;v_key text;v_factor numeric;v_source_unit text;v_line_count integer:=0;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id) or not private.has_permission('inventory.move',v_order.branch_id) then
  raise exception 'You do not have permission to issue production materials' using errcode='42501'; end if;
 if v_order.status not in ('released','in_progress') then raise exception 'Production order is not ready for material issue' using errcode='22023'; end if;
 if not exists(select 1 from public.warehouses w where w.id=p_warehouse_id and w.branch_id=v_order.branch_id and w.is_active) then
  raise exception 'Issue warehouse is invalid for this branch' using errcode='22023'; end if;
 for v_line in select value from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
  v_qty:=coalesce((v_line->>'quantity')::numeric,0);
  if v_qty<=0 then raise exception 'Issue quantity must be greater than zero' using errcode='22023'; end if;
  select * into v_mat from public.production_order_materials
   where id=(v_line->>'material_id')::uuid and production_order_id=p_order_id for update;
  if not found then raise exception 'Production material line not found' using errcode='P0002'; end if;
  if v_qty>v_mat.planned_quantity-v_mat.issued_quantity then
   raise exception 'Issue quantity exceeds the remaining requirement for material %',v_mat.material_product_id using errcode='23514'; end if;
  v_factor:=coalesce(v_mat.conversion_to_base,1);v_source_unit:=coalesce(v_mat.source_unit_code,v_mat.unit_code);
  if v_factor<=0 then raise exception 'Production material conversion must be positive' using errcode='23514'; end if;
  v_key:=p_warehouse_id::text||':'||v_mat.material_product_id::text||':'||coalesce(v_mat.variant_id::text,'');
  perform pg_advisory_xact_lock(hashtextextended(v_key,0));
  select coalesce(sum(quantity_in-quantity_out),0) into v_available from public.stock_movements
   where warehouse_id=p_warehouse_id and product_id=v_mat.material_product_id and variant_id is not distinct from v_mat.variant_id;
  if v_available<v_qty then raise exception 'Insufficient stock for production material %: available %, required %',v_mat.material_product_id,v_available,v_qty using errcode='23514'; end if;
  v_cost:=private.fifo_unit_cost(p_warehouse_id,v_mat.material_product_id,v_mat.variant_id,v_qty);
  insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
   quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,production_order_id,production_order_material_id)
  values(v_order.organization_id,v_order.branch_id,p_warehouse_id,v_mat.material_product_id,v_mat.variant_id,now(),'production_issue',
   0,v_qty,v_cost,auth.uid(),v_qty/v_factor,v_source_unit,v_factor,p_order_id,v_mat.id) returning id into v_movement_id;
  insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,
   quantity,unit_code,entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
  values(p_order_id,v_mat.id,'issued',v_mat.material_product_id,v_mat.variant_id,v_qty,v_mat.unit_code,v_qty/v_factor,v_source_unit,v_factor,
   v_cost,p_warehouse_id,v_movement_id,current_date,auth.uid());
  update public.production_order_materials set issued_quantity=issued_quantity+v_qty,
   unit_cost=case when issued_quantity+v_qty>0 then (issued_quantity*unit_cost+v_qty*v_cost)/(issued_quantity+v_qty) else v_cost end
   where id=v_mat.id;
  v_line_count:=v_line_count+1;
 end loop;
 if v_line_count=0 then raise exception 'Select at least one material line to issue' using errcode='22023'; end if;
 -- Full issue completes the order; otherwise it stays in_progress.
 if not exists(select 1 from public.production_order_materials where production_order_id=p_order_id and planned_quantity>issued_quantity) then
  update public.production_orders set status='ready_to_receive' where id=p_order_id;
 else
  update public.production_orders set status='in_progress' where id=p_order_id;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),'production_materials.issued','production_orders',p_order_id,
 jsonb_build_object('warehouse_id',p_warehouse_id,'lines',v_line_count));
end $function$;

-- dispatch_subcontract_materials_impl: weighted-average unit_cost across dispatch
-- batches (matching production issue) + auto-transition to ready_to_receive when
-- every planned material line is fully dispatched.
create or replace function private.dispatch_subcontract_materials_impl(p_job_id uuid,p_warehouse_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_job public.subcontract_jobs%rowtype;v_mat public.subcontract_job_materials%rowtype;v_qty numeric;v_available numeric;v_cost numeric;
 v_movement_id uuid;v_key text;v_factor numeric;v_source_unit text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_job from public.subcontract_jobs where id=p_job_id for update;
 if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
 if not private.has_permission('subcontracting.manage',v_job.branch_id) or not private.has_permission('inventory.move',v_job.branch_id) then
  raise exception 'You do not have permission to dispatch subcontract materials' using errcode='42501'; end if;
 if v_job.status not in ('draft','in_progress') then raise exception 'Subcontract job is not open for dispatch' using errcode='22023'; end if;
 if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_job.branch_id and is_active) then
  raise exception 'Dispatch warehouse is invalid' using errcode='22023'; end if;
 for v_mat in select * from public.subcontract_job_materials where subcontract_job_id=p_job_id and sent_quantity<planned_quantity for update loop
  v_qty:=v_mat.planned_quantity-v_mat.sent_quantity;v_factor:=coalesce(v_mat.conversion_to_base,1);v_source_unit:=coalesce(v_mat.source_unit_code,v_mat.unit_code);
  if v_factor<=0 then raise exception 'Subcontract material conversion must be positive' using errcode='23514'; end if;
  v_key:=p_warehouse_id::text||':'||v_mat.material_product_id::text||':'||coalesce(v_mat.variant_id::text,'');
  perform pg_advisory_xact_lock(hashtextextended(v_key,0));
  select coalesce(sum(quantity_in-quantity_out),0) into v_available from public.stock_movements
   where warehouse_id=p_warehouse_id and product_id=v_mat.material_product_id and variant_id is not distinct from v_mat.variant_id;
  if v_available<v_qty then raise exception 'Insufficient subcontract material stock: available %, required %',v_available,v_qty using errcode='23514'; end if;
  v_cost:=private.fifo_unit_cost(p_warehouse_id,v_mat.material_product_id,v_mat.variant_id,v_qty);
  insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
   quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,subcontract_job_id,subcontract_job_material_id)
  values(v_job.organization_id,v_job.branch_id,p_warehouse_id,v_mat.material_product_id,v_mat.variant_id,now(),'subcontract_sent',
   0,v_qty,v_cost,auth.uid(),v_qty/v_factor,v_source_unit,v_factor,p_job_id,v_mat.id) returning id into v_movement_id;
  insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
   entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
  values(p_job_id,'sent',v_mat.material_product_id,v_mat.variant_id,v_qty,v_mat.unit_code,v_qty/v_factor,v_source_unit,v_factor,
   v_cost,p_warehouse_id,v_movement_id,current_date,auth.uid());
  update public.subcontract_job_materials set sent_quantity=sent_quantity+v_qty,
   unit_cost=case when sent_quantity+v_qty>0 then (sent_quantity*unit_cost+v_qty*v_cost)/(sent_quantity+v_qty) else v_cost end
   where id=v_mat.id;
 end loop;
 -- Full dispatch completes the job; otherwise it stays in_progress.
 if not exists(select 1 from public.subcontract_job_materials where subcontract_job_id=p_job_id and planned_quantity>sent_quantity) then
  update public.subcontract_jobs set status='ready_to_receive',sent_at=coalesce(sent_at,now()) where id=p_job_id;
 else
  update public.subcontract_jobs set status='in_progress',sent_at=coalesce(sent_at,now()) where id=p_job_id;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract_materials.dispatched','subcontract_jobs',p_job_id,
 jsonb_build_object('warehouse_id',p_warehouse_id));
end $$;

-- edit_production_order_materials_impl: completion checks planned>issued only;
-- removal blocked only when issued>0 (consumed/waste no longer gate removal).
create or replace function private.edit_production_order_materials_impl(
  p_order_id uuid, p_lines jsonb, p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_order public.production_orders%rowtype;
  v_line jsonb;
  v_mat public.production_order_materials%rowtype;
  v_product public.products%rowtype;
  v_planned numeric;
  v_unit_code text;
  v_conversion numeric;
  v_before jsonb;
  v_after jsonb;
  v_seen uuid[] := '{}';
  v_remaining integer;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null or length(trim(p_reason)) > 500 then
    raise exception 'A reason for editing the production order materials is required' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' then
    raise exception 'Material lines must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then
    raise exception 'No material changes supplied' using errcode = '22023';
  end if;
  select * into v_order from public.production_orders where id = p_order_id for update;
  if not found then raise exception 'Production order not found' using errcode = 'P0002'; end if;
  if not private.has_permission('production.manage', v_order.branch_id) then
    raise exception 'Production management permission required' using errcode = '42501';
  end if;
  if v_order.status not in ('released', 'in_progress') then
    raise exception 'Production order materials can only be edited while released or in progress' using errcode = '22023';
  end if;
  if exists (select 1 from public.production_receipts where production_order_id = p_order_id) then
    raise exception 'Production order materials cannot be edited after output is received' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'material_id', m.id, 'material_product_id', m.material_product_id,
    'planned_quantity', m.planned_quantity, 'issued_quantity', m.issued_quantity,
    'variant_id', m.variant_id, 'unit_code', m.unit_code,
    'source_unit_code', m.source_unit_code, 'conversion_to_base', m.conversion_to_base
  ) order by m.id), '[]'::jsonb)
  into v_before
  from public.production_order_materials m where m.production_order_id = p_order_id;

  for v_line in select value from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    if nullif(v_line->>'material_id', '') is not null then
      if (v_line->>'material_id')::uuid = any (v_seen) then
        raise exception 'Duplicate material line in edit payload' using errcode = '22023';
      end if;
      v_seen := v_seen || (v_line->>'material_id')::uuid;
      select * into v_mat from public.production_order_materials
      where id = (v_line->>'material_id')::uuid and production_order_id = p_order_id for update;
      if not found then raise exception 'Production material line not found' using errcode = 'P0002'; end if;
      if coalesce((v_line->>'remove')::boolean, false) then
        if v_mat.issued_quantity > 0 then
          raise exception 'Cannot remove material % because quantities were already issued', v_mat.material_product_id using errcode = '23514';
        end if;
        delete from public.production_order_materials where id = v_mat.id;
      else
        v_planned := (v_line->>'planned_quantity')::numeric;
        if v_planned is null or v_planned <= 0 then
          raise exception 'Planned quantity must be greater than zero' using errcode = '22023';
        end if;
        if v_planned < v_mat.issued_quantity - 0.000001 then
          raise exception 'Planned quantity % is below the already issued quantity % for material %',
            v_planned, v_mat.issued_quantity, v_mat.material_product_id using errcode = '23514';
        end if;
        update public.production_order_materials set planned_quantity = v_planned where id = v_mat.id;
      end if;
    else
      select * into v_product from public.products
      where id = (v_line->>'material_product_id')::uuid
        and organization_id = v_order.organization_id and is_active;
      if not found then raise exception 'Material product is inactive or unrelated' using errcode = '22023'; end if;
      if v_product.product_kind = 'finished_good' or v_product.id = v_order.product_id then
        raise exception 'Finished products cannot be added as materials to this order' using errcode = '23514';
      end if;
      if nullif(v_line->>'variant_id', '') is null and exists (
        select 1 from public.product_variants pv where pv.product_id = v_product.id
      ) then raise exception 'A variant is required for this material' using errcode = '22023'; end if;
      if nullif(v_line->>'variant_id', '') is not null and not exists (
        select 1 from public.product_variants pv
        where pv.id = (v_line->>'variant_id')::uuid and pv.product_id = v_product.id
      ) then raise exception 'Material variant does not belong to its product' using errcode = '22023'; end if;
      if exists (
        select 1 from public.production_order_materials m
        where m.production_order_id = p_order_id
          and m.material_product_id = v_product.id
          and m.variant_id is not distinct from nullif(v_line->>'variant_id', '')::uuid
      ) then raise exception 'Material % is already on this order', v_product.id using errcode = '23514'; end if;
      v_unit_code := coalesce(nullif(trim(v_line->>'unit_code'), ''), v_product.base_unit);
      v_conversion := coalesce(nullif(v_line->>'conversion_to_base', '')::numeric, 1);
      if v_conversion <= 0 or v_unit_code is null then
        raise exception 'Material unit conversion is invalid' using errcode = '22023';
      end if;
      if v_unit_code = v_product.base_unit then
        if v_conversion <> 1 then raise exception 'Base unit conversion must equal one' using errcode = '22023'; end if;
      elsif not exists (
        select 1 from public.product_units pu
        where pu.product_id = v_product.id and pu.unit_code = v_unit_code
          and pu.conversion_to_base = v_conversion
      ) then raise exception 'Selected unit is not configured for this material' using errcode = '22023';
      end if;
      v_planned := (v_line->>'planned_quantity')::numeric;
      if v_planned is null or v_planned <= 0 then
        raise exception 'Planned quantity must be greater than zero' using errcode = '22023';
      end if;
      insert into public.production_order_materials(
        production_order_id, material_product_id, variant_id, unit_code,
        planned_quantity, source_unit_code, conversion_to_base
      ) values (
        p_order_id, v_product.id, nullif(v_line->>'variant_id', '')::uuid, v_product.base_unit,
        v_planned * v_conversion, v_unit_code, v_conversion
      );
    end if;
  end loop;

  select count(*) into v_remaining from public.production_order_materials where production_order_id = p_order_id;
  if v_remaining = 0 then
    raise exception 'A production order must keep at least one material line' using errcode = '23514';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'material_id', m.id, 'material_product_id', m.material_product_id,
    'planned_quantity', m.planned_quantity, 'issued_quantity', m.issued_quantity,
    'variant_id', m.variant_id, 'unit_code', m.unit_code,
    'source_unit_code', m.source_unit_code, 'conversion_to_base', m.conversion_to_base
  ) order by m.id), '[]'::jsonb)
  into v_after
  from public.production_order_materials m where m.production_order_id = p_order_id;

  -- If the edit completes the issue (planned lowered to the issued quantity),
  -- move the order to ready_to_receive here; otherwise it would strand
  -- in in_progress with no UI path forward.
  if v_order.status = 'in_progress'
     and not exists (select 1 from public.production_order_materials m where m.production_order_id = p_order_id
       and m.planned_quantity > m.issued_quantity) then
    update public.production_orders set status = 'ready_to_receive' where id = p_order_id;
  end if;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_order.organization_id, v_order.branch_id, auth.uid(), 'production_order.materials_edited', 'production_orders', p_order_id,
    jsonb_build_object('materials', v_before),
    jsonb_build_object('materials', v_after, 'reason', trim(p_reason)));
end;
$function$;

-- edit_subcontract_job_materials_impl: completion checks planned>sent only;
-- removal blocked only when sent>0.
create or replace function private.edit_subcontract_job_materials_impl(
  p_job_id uuid, p_lines jsonb, p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_job public.subcontract_jobs%rowtype;
  v_line jsonb;
  v_mat public.subcontract_job_materials%rowtype;
  v_product public.products%rowtype;
  v_planned numeric;
  v_unit_code text;
  v_conversion numeric;
  v_before jsonb;
  v_after jsonb;
  v_seen uuid[] := '{}';
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null or length(trim(p_reason)) > 500 then
    raise exception 'A reason for editing the subcontract materials is required' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' then
    raise exception 'Material lines must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then
    raise exception 'No material changes supplied' using errcode = '22023';
  end if;
  select * into v_job from public.subcontract_jobs where id = p_job_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode = 'P0002'; end if;
  if not private.has_permission('subcontracting.manage', v_job.branch_id) then
    raise exception 'Subcontracting management permission required' using errcode = '42501';
  end if;
  if v_job.status not in ('draft', 'in_progress') then
    raise exception 'Subcontract materials can only be edited while the job is draft or in progress' using errcode = '22023';
  end if;
  if exists (select 1 from public.subcontract_job_receipts where subcontract_job_id = p_job_id) then
    raise exception 'Subcontract materials cannot be edited after output is received' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'material_id', m.id, 'material_product_id', m.material_product_id,
    'planned_quantity', m.planned_quantity, 'sent_quantity', m.sent_quantity,
    'variant_id', m.variant_id, 'unit_code', m.unit_code,
    'source_unit_code', m.source_unit_code, 'conversion_to_base', m.conversion_to_base
  ) order by m.id), '[]'::jsonb)
  into v_before
  from public.subcontract_job_materials m where m.subcontract_job_id = p_job_id;

  for v_line in select value from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    if nullif(v_line->>'material_id', '') is not null then
      if (v_line->>'material_id')::uuid = any (v_seen) then
        raise exception 'Duplicate material line in edit payload' using errcode = '22023';
      end if;
      v_seen := v_seen || (v_line->>'material_id')::uuid;
      select * into v_mat from public.subcontract_job_materials
      where id = (v_line->>'material_id')::uuid and subcontract_job_id = p_job_id for update;
      if not found then raise exception 'Subcontract material line not found' using errcode = 'P0002'; end if;
      if coalesce((v_line->>'remove')::boolean, false) then
        if v_mat.sent_quantity > 0 then
          raise exception 'Cannot remove material % because quantities were already dispatched', v_mat.material_product_id using errcode = '23514';
        end if;
        delete from public.subcontract_job_materials where id = v_mat.id;
      else
        v_planned := (v_line->>'planned_quantity')::numeric;
        if v_planned is null or v_planned <= 0 then
          raise exception 'Planned quantity must be greater than zero' using errcode = '22023';
        end if;
        if v_planned < v_mat.sent_quantity - 0.000001 then
          raise exception 'Planned quantity % is below the already dispatched quantity % for material %',
            v_planned, v_mat.sent_quantity, v_mat.material_product_id using errcode = '23514';
        end if;
        update public.subcontract_job_materials set planned_quantity = v_planned where id = v_mat.id;
      end if;
    else
      select * into v_product from public.products
      where id = (v_line->>'material_product_id')::uuid
        and organization_id = v_job.organization_id and is_active;
      if not found then raise exception 'Material product is inactive or unrelated' using errcode = '22023'; end if;
      if v_product.product_kind = 'finished_good' or v_product.id = v_job.product_id then
        raise exception 'Finished products cannot be added as materials to this job' using errcode = '23514';
      end if;
      if nullif(v_line->>'variant_id', '') is null and exists (
        select 1 from public.product_variants pv where pv.product_id = v_product.id
      ) then raise exception 'A variant is required for this material' using errcode = '22023'; end if;
      if nullif(v_line->>'variant_id', '') is not null and not exists (
        select 1 from public.product_variants pv
        where pv.id = (v_line->>'variant_id')::uuid and pv.product_id = v_product.id
      ) then raise exception 'Material variant does not belong to its product' using errcode = '22023'; end if;
      if exists (
        select 1 from public.subcontract_job_materials m
        where m.subcontract_job_id = p_job_id
          and m.material_product_id = v_product.id
          and m.variant_id is not distinct from nullif(v_line->>'variant_id', '')::uuid
      ) then raise exception 'Material % is already on this job', v_product.id using errcode = '23514'; end if;
      v_unit_code := coalesce(nullif(trim(v_line->>'unit_code'), ''), v_product.base_unit);
      v_conversion := coalesce(nullif(v_line->>'conversion_to_base', '')::numeric, 1);
      if v_conversion <= 0 or v_unit_code is null then
        raise exception 'Material unit conversion is invalid' using errcode = '22023';
      end if;
      if v_unit_code = v_product.base_unit then
        if v_conversion <> 1 then raise exception 'Base unit conversion must equal one' using errcode = '22023'; end if;
      elsif not exists (
        select 1 from public.product_units pu
        where pu.product_id = v_product.id and pu.unit_code = v_unit_code
          and pu.conversion_to_base = v_conversion
      ) then raise exception 'Selected unit is not configured for this material' using errcode = '22023';
      end if;
      v_planned := (v_line->>'planned_quantity')::numeric;
      if v_planned is null or v_planned <= 0 then
        raise exception 'Planned quantity must be greater than zero' using errcode = '22023';
      end if;
      insert into public.subcontract_job_materials(
        subcontract_job_id, material_product_id, variant_id, unit_code,
        planned_quantity, source_unit_code, conversion_to_base
      ) values (
        p_job_id, v_product.id, nullif(v_line->>'variant_id', '')::uuid, v_product.base_unit,
        v_planned * v_conversion, v_unit_code, v_conversion
      );
    end if;
  end loop;

  -- If the edit completes the dispatch plan (planned lowered to the dispatched
  -- quantity), move the job to ready_to_receive here; otherwise it would
  -- strand in in_progress with no UI path forward.
  if v_job.status = 'in_progress'
     and not exists (select 1 from public.subcontract_job_materials m where m.subcontract_job_id = p_job_id
       and m.planned_quantity > m.sent_quantity) then
    update public.subcontract_jobs set status = 'ready_to_receive' where id = p_job_id;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'material_id', m.id, 'material_product_id', m.material_product_id,
    'planned_quantity', m.planned_quantity, 'sent_quantity', m.sent_quantity,
    'variant_id', m.variant_id, 'unit_code', m.unit_code,
    'source_unit_code', m.source_unit_code, 'conversion_to_base', m.conversion_to_base
  ) order by m.id), '[]'::jsonb)
  into v_after
  from public.subcontract_job_materials m where m.subcontract_job_id = p_job_id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_job.organization_id, v_job.branch_id, auth.uid(), 'subcontract_job.materials_edited', 'subcontract_jobs', p_job_id,
    jsonb_build_object('materials', v_before),
    jsonb_build_object('materials', v_after, 'reason', trim(p_reason)));
end;
$function$;

-- Legacy usage RPCs stay available for backward compatibility and legacy returns,
-- but their completion condition is aligned to full-issue semantics: only a fully
-- issued plan can move an order/job to ready_to_receive (no longer gated on
-- consumed/returned/waste reconciliation).
create or replace function private.record_production_material_usage_impl(p_order_id uuid,p_lines jsonb)
returns void language plpgsql security definer set search_path='' as $function$
declare v_order public.production_orders%rowtype;v_line jsonb;v_mat public.production_order_materials%rowtype;
 v_consumed numeric;v_returned numeric;v_waste numeric;v_wh uuid;v_movement_id uuid;v_factor numeric;v_source_unit text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id) or not private.has_permission('inventory.move',v_order.branch_id) then
  raise exception 'You do not have permission to record production material usage' using errcode='42501'; end if;
 if v_order.status not in ('in_progress','ready_to_receive') or exists(select 1 from public.production_receipts where production_order_id=p_order_id) then
  raise exception 'Material usage is locked after production output is received' using errcode='22023'; end if;
 for v_line in select value from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
  select * into v_mat from public.production_order_materials where id=(v_line->>'material_id')::uuid and production_order_id=p_order_id for update;
  if not found then raise exception 'Production material line not found' using errcode='P0002'; end if;
  v_factor:=coalesce(v_mat.conversion_to_base,1);v_source_unit:=coalesce(v_mat.source_unit_code,v_mat.unit_code);
  if v_factor<=0 then raise exception 'Production material conversion must be positive' using errcode='23514'; end if;
  v_consumed:=coalesce((v_line->>'consumed_quantity')::numeric,0);
  v_returned:=coalesce((v_line->>'returned_quantity')::numeric,0);
  v_waste:=coalesce((v_line->>'waste_quantity')::numeric,0);
  if v_consumed<0 or v_returned<0 or v_waste<0 or v_consumed+v_returned+v_waste<=0
   or v_consumed+v_returned+v_waste>v_mat.issued_quantity-v_mat.consumed_quantity-v_mat.returned_quantity-v_mat.waste_quantity then
   raise exception 'Material usage quantities exceed the issued balance' using errcode='23514'; end if;
  if v_returned>0 then
   v_wh:=nullif(v_line->>'warehouse_id','')::uuid;
   if v_wh is null or not exists(select 1 from public.warehouses where id=v_wh and branch_id=v_order.branch_id and is_active) then
    raise exception 'A valid return warehouse is required' using errcode='22023'; end if;
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,production_order_id,production_order_material_id)
   values(v_order.organization_id,v_order.branch_id,v_wh,v_mat.material_product_id,v_mat.variant_id,now(),'production_return',
    v_returned,0,v_mat.unit_cost,auth.uid(),v_returned/v_factor,v_source_unit,v_factor,p_order_id,v_mat.id) returning id into v_movement_id;
   insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,
    quantity,unit_code,entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
   values(p_order_id,v_mat.id,'returned',v_mat.material_product_id,v_mat.variant_id,v_returned,v_mat.unit_code,v_returned/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,v_wh,v_movement_id,current_date,auth.uid());
  end if;
  if v_consumed>0 then
   insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,
    quantity,unit_code,entered_quantity,source_unit_code,conversion_to_base,unit_cost,transaction_date,created_by)
   values(p_order_id,v_mat.id,'consumed',v_mat.material_product_id,v_mat.variant_id,v_consumed,v_mat.unit_code,v_consumed/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,current_date,auth.uid());
  end if;
  if v_waste>0 then
   insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,
    quantity,unit_code,entered_quantity,source_unit_code,conversion_to_base,unit_cost,transaction_date,created_by)
   values(p_order_id,v_mat.id,'waste',v_mat.material_product_id,v_mat.variant_id,v_waste,v_mat.unit_code,v_waste/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,current_date,auth.uid());
  end if;
  update public.production_order_materials set consumed_quantity=consumed_quantity+v_consumed,
   returned_quantity=returned_quantity+v_returned,waste_quantity=waste_quantity+v_waste where id=v_mat.id;
 end loop;
 if not exists(select 1 from public.production_order_materials where production_order_id=p_order_id
  and planned_quantity>issued_quantity) then
  update public.production_orders set status='ready_to_receive' where id=p_order_id;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),'production_materials.reconciled','production_orders',p_order_id,jsonb_build_object('status','updated'));
end $function$;

create or replace function private.record_subcontract_material_usage_impl(p_job_id uuid,p_lines jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare v_job public.subcontract_jobs%rowtype;v_line jsonb;v_mat public.subcontract_job_materials%rowtype;
 v_consumed numeric;v_returned numeric;v_waste numeric;v_wh uuid;v_movement_id uuid;v_factor numeric;v_source_unit text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_job from public.subcontract_jobs where id=p_job_id for update;
 if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
 if not private.has_permission('subcontracting.manage',v_job.branch_id) or not private.has_permission('inventory.move',v_job.branch_id) then
  raise exception 'You do not have permission to record subcontract material usage' using errcode='42501'; end if;
 if v_job.status not in ('in_progress','ready_to_receive') or exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=p_job_id) then
  raise exception 'Material usage is locked after subcontract output receipt' using errcode='22023'; end if;
 for v_line in select value from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
  select * into v_mat from public.subcontract_job_materials where id=(v_line->>'material_id')::uuid and subcontract_job_id=p_job_id for update;
  if not found then raise exception 'Subcontract material line not found' using errcode='P0002'; end if;
  v_factor:=coalesce(v_mat.conversion_to_base,1);v_source_unit:=coalesce(v_mat.source_unit_code,v_mat.unit_code);
  if v_factor<=0 then raise exception 'Subcontract material conversion must be positive' using errcode='23514'; end if;
  v_consumed:=coalesce((v_line->>'consumed_quantity')::numeric,0);v_returned:=coalesce((v_line->>'returned_quantity')::numeric,0);v_waste:=coalesce((v_line->>'waste_quantity')::numeric,0);
  if v_consumed<0 or v_returned<0 or v_waste<0 or v_consumed+v_returned+v_waste<=0
   or v_consumed+v_returned+v_waste>v_mat.sent_quantity-v_mat.consumed_quantity-v_mat.returned_quantity-v_mat.waste_quantity then
   raise exception 'Subcontract material usage exceeds dispatched quantity' using errcode='23514'; end if;
  if v_returned>0 then
   v_wh:=nullif(v_line->>'warehouse_id','')::uuid;
   if v_wh is null or not exists(select 1 from public.warehouses where id=v_wh and branch_id=v_job.branch_id and is_active) then
    raise exception 'A valid return warehouse is required' using errcode='22023'; end if;
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,subcontract_job_id,subcontract_job_material_id)
   values(v_job.organization_id,v_job.branch_id,v_wh,v_mat.material_product_id,v_mat.variant_id,now(),'subcontract_return',
    v_returned,0,v_mat.unit_cost,auth.uid(),v_returned/v_factor,v_source_unit,v_factor,p_job_id,v_mat.id) returning id into v_movement_id;
   insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
    entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
   values(p_job_id,'returned',v_mat.material_product_id,v_mat.variant_id,v_returned,v_mat.unit_code,v_returned/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,v_wh,v_movement_id,current_date,auth.uid());
  end if;
  if v_consumed>0 then
   insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
    entered_quantity,source_unit_code,conversion_to_base,unit_cost,transaction_date,created_by)
   values(p_job_id,'consumed',v_mat.material_product_id,v_mat.variant_id,v_consumed,v_mat.unit_code,v_consumed/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,current_date,auth.uid());
  end if;
  if v_waste>0 then
   insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
    entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
   values(p_job_id,'waste',v_mat.material_product_id,v_mat.variant_id,v_waste,v_mat.unit_code,v_waste/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,current_date,auth.uid());
  end if;
  update public.subcontract_job_materials set consumed_quantity=consumed_quantity+v_consumed,
   returned_quantity=returned_quantity+v_returned,waste_quantity=waste_quantity+v_waste where id=v_mat.id;
 end loop;
 if not exists(select 1 from public.subcontract_job_materials where subcontract_job_id=p_job_id
  and planned_quantity>sent_quantity) then
  update public.subcontract_jobs set status='ready_to_receive' where id=p_job_id;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract_materials.reconciled','subcontract_jobs',p_job_id,jsonb_build_object('status','updated'));
end $$;

-- Grants/revokes (re-asserted for the recreated private functions; signatures unchanged).
revoke all on function private.receive_production_output_impl(uuid,uuid,numeric,numeric,numeric,date,text) from public,anon;
revoke all on function private.receive_production_output_impl(uuid,uuid,numeric,numeric,numeric,date,text) from authenticated;
grant execute on function private.receive_production_output_impl(uuid,uuid,numeric,numeric,numeric,date,text) to authenticated;

revoke all on function private.receive_subcontract_output_impl(uuid,uuid,numeric,numeric,numeric,date,text) from public,anon;
revoke all on function private.receive_subcontract_output_impl(uuid,uuid,numeric,numeric,numeric,date,text) from authenticated;
grant execute on function private.receive_subcontract_output_impl(uuid,uuid,numeric,numeric,numeric,date,text) to authenticated;

revoke all on function private.issue_production_materials_impl(uuid,uuid) from public,anon;
revoke all on function private.issue_production_materials_impl(uuid,uuid) from authenticated;
grant execute on function private.issue_production_materials_impl(uuid,uuid) to authenticated;

revoke all on function private.issue_production_materials_selected_impl(uuid,uuid,jsonb) from public,anon;
revoke all on function private.issue_production_materials_selected_impl(uuid,uuid,jsonb) from authenticated;
grant execute on function private.issue_production_materials_selected_impl(uuid,uuid,jsonb) to authenticated;

revoke all on function private.dispatch_subcontract_materials_impl(uuid,uuid) from public,anon;
revoke all on function private.dispatch_subcontract_materials_impl(uuid,uuid) from authenticated;
grant execute on function private.dispatch_subcontract_materials_impl(uuid,uuid) to authenticated;

revoke all on function private.edit_production_order_materials_impl(uuid,jsonb,text) from public,anon;
revoke all on function private.edit_production_order_materials_impl(uuid,jsonb,text) from authenticated;
grant execute on function private.edit_production_order_materials_impl(uuid,jsonb,text) to authenticated;

revoke all on function private.edit_subcontract_job_materials_impl(uuid,jsonb,text) from public,anon;
revoke all on function private.edit_subcontract_job_materials_impl(uuid,jsonb,text) from authenticated;
grant execute on function private.edit_subcontract_job_materials_impl(uuid,jsonb,text) to authenticated;

revoke all on function private.record_production_material_usage_impl(uuid,jsonb) from public,anon;
revoke all on function private.record_production_material_usage_impl(uuid,jsonb) from authenticated;
grant execute on function private.record_production_material_usage_impl(uuid,jsonb) to authenticated;

revoke all on function private.record_subcontract_material_usage_impl(uuid,jsonb) from public,anon;
revoke all on function private.record_subcontract_material_usage_impl(uuid,jsonb) from authenticated;
grant execute on function private.record_subcontract_material_usage_impl(uuid,jsonb) to authenticated;
