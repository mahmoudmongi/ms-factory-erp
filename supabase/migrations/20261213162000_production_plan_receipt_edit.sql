-- POSTED PRODUCTION / SUBCONTRACT / EXTERNAL-OPERATION EDIT (2026-12-14):
--   * planned quantities of production orders, subcontract jobs and
--     external operations become editable after receipt, guarded so the
--     new plan can never drop below quantities already received, sold or
--     dispatched (Arabic rejection naming both numbers);
--   * receipt batches (accepted/rejected) become editable after receipt:
--     the accepted quantity may never drop below the quantity already
--     consumed/sold from that batch's FIFO layer. The stock movement and
--     its cost layer are adjusted by the delta (never deleted), and a
--     compensating manufacturing journal (1320<->1310 for accepted,
--     7300<->1310 for rejected) keeps GL and subledger equal, following
--     the late-cost variance pattern of 20261213143000. Receipt rows are
--     updated in place; their unit_cost is never rewritten.
-- The sold/consumed quantity of a batch is derived exactly like the
-- ACC-H09 late-cost guard: movement quantity_in minus the quantity
-- still remaining in the linked FIFO cost layer. A missing layer on a
-- legacy movement makes the consumed share unverifiable, so decreasing
-- the accepted quantity is refused instead of guessing zero.

create or replace function private.edit_production_order_plan_impl(
  p_order_id uuid, p_planned_quantity numeric, p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_order public.production_orders%rowtype;
  v_received_total numeric := 0;
  v_consumed_total numeric := 0;
  v_missing_layer boolean := false;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the production order is required' using errcode = '22023';
  end if;
  select * into v_order from public.production_orders where id = p_order_id for update;
  if not found then raise exception 'Production order not found' using errcode = 'P0002'; end if;
  if not private.has_permission('production.manage', v_order.branch_id) then
    raise exception 'Production management permission required' using errcode = '42501';
  end if;
  if v_order.status = 'cancelled' then
    raise exception 'A cancelled production order cannot be edited' using errcode = '22023';
  end if;
  if p_planned_quantity is null or p_planned_quantity <= 0 then
    raise exception 'Planned quantity must be greater than zero' using errcode = '22023';
  end if;

  select coalesce(sum(received_quantity), 0) into v_received_total
  from public.production_receipts where production_order_id = p_order_id;

  select coalesce(sum(greatest(m.quantity_in - coalesce(l.remaining, 0), 0)), 0),
         bool_or(l.id is null and m.quantity_in > 0)
    into v_consumed_total, v_missing_layer
  from public.production_receipts r
  join public.stock_movements m on m.id = r.stock_movement_id
  left join lateral (
    select id, sum(quantity_remaining) as remaining
    from public.stock_cost_layers where source_movement_id = m.id group by id
  ) l on true
  where r.production_order_id = p_order_id;

  if p_planned_quantity < v_received_total - 0.000001
     or p_planned_quantity < v_consumed_total - 0.000001 then
    raise exception 'لا يمكن التعديل: الكمية المستلمة أو المباعة المرتبطة بهذا الأمر هي % (منها مستهلكة/مباعة %) وهي أكبر من الكمية المخططة المعدّلة %',
      v_received_total, v_consumed_total, p_planned_quantity using errcode = 'P0001';
  end if;

  update public.production_orders
     set planned_quantity = p_planned_quantity,
         status = case
           when status = 'completed' and v_received_total < p_planned_quantity - 0.000001 then 'ready_to_receive'
           when status <> 'completed' and v_received_total >= p_planned_quantity - 0.000001 and v_received_total > 0 then 'completed'
           else status end
   where id = p_order_id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_order.organization_id, v_order.branch_id, auth.uid(), 'production_order.plan_edited', 'production_orders', p_order_id,
    jsonb_build_object('planned_quantity', v_order.planned_quantity, 'status', v_order.status),
    jsonb_build_object('planned_quantity', p_planned_quantity, 'received_total', v_received_total,
      'consumed_total', v_consumed_total, 'reason', trim(p_reason)));
end;
$function$;

create or replace function public.edit_production_order_plan(
  p_order_id uuid, p_planned_quantity numeric, p_reason text
) returns void
language sql security invoker set search_path = ''
as $function$ select private.edit_production_order_plan_impl($1, $2, $3); $function$;
create or replace function private.edit_production_receipt_impl(
  p_receipt_id uuid, p_received_quantity numeric, p_accepted_quantity numeric,
  p_rejected_quantity numeric, p_reason text, p_notes text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $function$
declare
  v_receipt public.production_receipts%rowtype;
  v_order public.production_orders%rowtype;
  v_movement public.stock_movements%rowtype;
  v_layer_count integer := 0;
  v_layer_remaining numeric := 0;
  v_layer_cost numeric := 0;
  v_consumed numeric := 0;
  v_delta_accepted numeric := 0;
  v_delta_rejected numeric := 0;
  v_unit_cost numeric := 0;
  v_new_movement_id uuid;
  v_journal_id uuid;
  v_total_received numeric := 0;
  v_total_accepted numeric := 0;
  v_total_rejected numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the production receipt is required' using errcode = '22023';
  end if;
  select * into v_receipt from public.production_receipts where id = p_receipt_id;
  if not found then raise exception 'Production receipt not found' using errcode = 'P0002'; end if;

  select * into v_order from public.production_orders where id = v_receipt.production_order_id for update;
  if not found then raise exception 'Production order not found' using errcode = 'P0002'; end if;
  if not private.has_permission('production.manage', v_order.branch_id)
     or not private.has_permission('inventory.move', v_order.branch_id)
     or not private.has_permission('accounting.journal.post', v_order.branch_id) then
    raise exception 'Production receipt edit requires production, inventory move and journal post permissions' using errcode = '42501';
  end if;
  if v_order.status not in ('ready_to_receive', 'completed') then
    raise exception 'Only receipts on an order awaiting or having completed receipt can be edited' using errcode = '22023';
  end if;

  select * into v_receipt from public.production_receipts where id = p_receipt_id for update;
  if not found or v_receipt.production_order_id is distinct from v_order.id then
    raise exception 'Production receipt not found' using errcode = 'P0002';
  end if;

  if p_received_quantity is null or p_received_quantity <= 0
     or p_accepted_quantity is null or p_accepted_quantity < 0
     or p_rejected_quantity is null or p_rejected_quantity < 0
     or abs(p_accepted_quantity + p_rejected_quantity - p_received_quantity) > 0.000001 then
    raise exception 'Received quantity must equal accepted plus rejected and stay positive' using errcode = '22023';
  end if;

  select coalesce(sum(received_quantity), 0) - v_receipt.received_quantity + p_received_quantity
    into v_total_received
  from public.production_receipts where production_order_id = v_order.id;
  if v_total_received > v_order.planned_quantity + 0.000001 then
    raise exception 'لا يمكن التعديل: إجمالي المستلم بعد التعديل % أكبر من الكمية المخططة للأمر %',
      v_total_received, v_order.planned_quantity using errcode = 'P0001';
  end if;
  v_unit_cost := coalesce(v_receipt.unit_cost, 0);
  if v_receipt.stock_movement_id is not null then
    select * into v_movement from public.stock_movements where id = v_receipt.stock_movement_id for update;
  end if;

  if v_movement.id is not null then
    select count(*), coalesce(sum(quantity_remaining), 0), coalesce(max(unit_cost), 0)
      into v_layer_count, v_layer_remaining, v_layer_cost
    from public.stock_cost_layers where source_movement_id = v_movement.id;
    if v_layer_count = 0 and v_movement.quantity_in > 0
       and p_accepted_quantity < v_receipt.accepted_quantity - 0.000001 then
      raise exception 'لا يمكن خفض الكمية المقبولة: طبقة تكلفة هذه الدفعة غير مرتبطة بحركتها فلا يمكن التحقق من الكمية المباعة منها؛ عاين المخزون أولاً ثم أعد المحاولة'
        using errcode = 'P0001';
    end if;
    v_consumed := greatest(v_movement.quantity_in - v_layer_remaining, 0);
    if v_layer_count > 0 and v_layer_cost > 0 then v_unit_cost := v_layer_cost; end if;
  end if;

  if p_accepted_quantity < v_consumed - 0.000001 then
    raise exception 'لا يمكن التعديل: الكمية المباعة أو المستهلكة المرتبطة بهذه الدفعة من المخزون هي % وهي أكبر من الكمية المقبولة المعدّلة %',
      v_consumed, p_accepted_quantity using errcode = 'P0001';
  end if;

  v_delta_accepted := p_accepted_quantity - v_receipt.accepted_quantity;
  v_delta_rejected := p_rejected_quantity - v_receipt.rejected_quantity;

  if v_movement.id is null and p_accepted_quantity > 0 then
    -- Batch had no accepted stock yet: inserting the movement posts the
    -- Dr1320/Cr1310 journal and creates the FIFO layer via triggers.
    insert into public.stock_movements(
      organization_id, branch_id, warehouse_id, product_id, variant_id, movement_date, movement_type,
      quantity_in, quantity_out, unit_cost, created_by, entered_quantity, unit_code, conversion_to_base,
      production_order_id, production_receipt_id
    )
    select v_order.organization_id, v_order.branch_id, v_receipt.warehouse_id, v_order.product_id, v_order.variant_id,
      coalesce(v_receipt.receipt_date, current_date)::timestamptz, 'production_receipt',
      p_accepted_quantity, 0, v_unit_cost, auth.uid(),
      p_accepted_quantity, p.base_unit, 1, v_order.id, p_receipt_id
    from public.products p where p.id = v_order.product_id
    returning id into v_new_movement_id;
    v_movement.id := v_new_movement_id;
    v_delta_accepted := 0;
  elsif v_movement.id is not null and v_delta_accepted <> 0 then
    update public.stock_movements
       set quantity_in = quantity_in + v_delta_accepted,
           entered_quantity = entered_quantity + v_delta_accepted
     where id = v_movement.id;
    if v_layer_count > 0 then
      update public.stock_cost_layers
         set quantity_remaining = quantity_remaining + v_delta_accepted
       where source_movement_id = v_movement.id;
    elsif v_delta_accepted > 0 then
      insert into public.stock_cost_layers(
        organization_id, branch_id, warehouse_id, product_id, variant_id,
        quantity_remaining, unit_cost, layer_date, source_movement_id)
      values (v_movement.organization_id, v_movement.branch_id, v_movement.warehouse_id,
        v_movement.product_id, v_movement.variant_id, v_delta_accepted,
        v_unit_cost, v_movement.movement_date, v_movement.id);
    end if;
    v_journal_id := private.create_manufacturing_journal(
      v_order.organization_id, v_order.branch_id, current_date,
      'Production receipt correction (accepted) / ' || v_order.order_number || ' — ' || trim(p_reason),
      case when v_delta_accepted > 0 then '1320' else '1310' end,
      case when v_delta_accepted > 0 then '1310' else '1320' end,
      round(abs(v_delta_accepted) * v_unit_cost, 4));
  end if;

  if v_delta_rejected <> 0 then
    perform private.create_manufacturing_journal(
      v_order.organization_id, v_order.branch_id, current_date,
      'Production receipt correction (rejected) / ' || v_order.order_number || ' — ' || trim(p_reason),
      case when v_delta_rejected > 0 then '7300' else '1310' end,
      case when v_delta_rejected > 0 then '1310' else '7300' end,
      round(abs(v_delta_rejected) * coalesce(v_receipt.unit_cost, 0), 4));
  end if;

  update public.production_receipts
     set received_quantity = p_received_quantity,
         accepted_quantity = p_accepted_quantity,
         rejected_quantity = p_rejected_quantity,
         stock_movement_id = coalesce(v_movement.id, stock_movement_id),
         notes = case when p_notes is null then notes else nullif(trim(p_notes), '') end
   where id = p_receipt_id;

  select coalesce(sum(received_quantity), 0), coalesce(sum(accepted_quantity), 0), coalesce(sum(rejected_quantity), 0)
    into v_total_received, v_total_accepted, v_total_rejected
  from public.production_receipts where production_order_id = v_order.id;

  update public.production_orders
     set produced_quantity = v_total_accepted,
         rejected_quantity = v_total_rejected,
         status = case when v_total_received >= planned_quantity - 0.000001 then 'completed' else 'ready_to_receive' end
   where id = v_order.id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_order.organization_id, v_order.branch_id, auth.uid(), 'production_receipt.edited', 'production_receipts', p_receipt_id,
    jsonb_build_object('received_quantity', v_receipt.received_quantity, 'accepted_quantity', v_receipt.accepted_quantity, 'rejected_quantity', v_receipt.rejected_quantity),
    jsonb_build_object('received_quantity', p_received_quantity, 'accepted_quantity', p_accepted_quantity,
      'rejected_quantity', p_rejected_quantity, 'consumed_quantity', v_consumed,
      'reason', trim(p_reason), 'journal_id', v_journal_id));
  return p_receipt_id;
end;
$function$;

create or replace function public.edit_production_receipt(
  p_receipt_id uuid, p_received_quantity numeric, p_accepted_quantity numeric,
  p_rejected_quantity numeric, p_reason text, p_notes text default null
) returns uuid
language sql security invoker set search_path = ''
as $function$ select private.edit_production_receipt_impl($1, $2, $3, $4, $5, $6); $function$;
create or replace function private.edit_subcontract_job_plan_impl(
  p_job_id uuid, p_planned_quantity numeric, p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_job public.subcontract_jobs%rowtype;
  v_received_total numeric := 0;
  v_consumed_total numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the subcontract job is required' using errcode = '22023';
  end if;
  select * into v_job from public.subcontract_jobs where id = p_job_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode = 'P0002'; end if;
  if not private.has_permission('subcontracting.manage', v_job.branch_id) then
    raise exception 'Subcontracting management permission required' using errcode = '42501';
  end if;
  if v_job.status = 'cancelled' then
    raise exception 'A cancelled subcontract job cannot be edited' using errcode = '22023';
  end if;
  if p_planned_quantity is null or p_planned_quantity <= 0 then
    raise exception 'Planned quantity must be greater than zero' using errcode = '22023';
  end if;

  select coalesce(sum(received_quantity), 0) into v_received_total
  from public.subcontract_job_receipts where subcontract_job_id = p_job_id;

  select coalesce(sum(greatest(m.quantity_in - coalesce(l.remaining, 0), 0)), 0)
    into v_consumed_total
  from public.subcontract_job_receipts r
  join public.stock_movements m on m.id = r.stock_movement_id
  left join lateral (
    select id, sum(quantity_remaining) as remaining
    from public.stock_cost_layers where source_movement_id = m.id group by id
  ) l on true
  where r.subcontract_job_id = p_job_id;

  if p_planned_quantity < v_received_total - 0.000001
     or p_planned_quantity < v_consumed_total - 0.000001 then
    raise exception 'لا يمكن التعديل: الكمية المستلمة أو المباعة المرتبطة بهذا التعهيد هي % (منها مستهلكة/مباعة %) وهي أكبر من الكمية المخططة المعدّلة %',
      v_received_total, v_consumed_total, p_planned_quantity using errcode = 'P0001';
  end if;

  update public.subcontract_jobs
     set planned_quantity = p_planned_quantity,
         status = case
           when status = 'completed' and v_received_total < p_planned_quantity - 0.000001 then 'ready_to_receive'
           when status <> 'completed' and v_received_total >= p_planned_quantity - 0.000001 and v_received_total > 0 then 'completed'
           else status end
   where id = p_job_id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_job.organization_id, v_job.branch_id, auth.uid(), 'subcontract_job.plan_edited', 'subcontract_jobs', p_job_id,
    jsonb_build_object('planned_quantity', v_job.planned_quantity, 'status', v_job.status),
    jsonb_build_object('planned_quantity', p_planned_quantity, 'received_total', v_received_total,
      'consumed_total', v_consumed_total, 'reason', trim(p_reason)));
end;
$function$;

create or replace function public.edit_subcontract_job_plan(
  p_job_id uuid, p_planned_quantity numeric, p_reason text
) returns void
language sql security invoker set search_path = ''
as $function$ select private.edit_subcontract_job_plan_impl($1, $2, $3); $function$;
create or replace function private.edit_subcontract_receipt_impl(
  p_receipt_id uuid, p_received_quantity numeric, p_accepted_quantity numeric,
  p_rejected_quantity numeric, p_reason text, p_notes text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $function$
declare
  v_receipt public.subcontract_job_receipts%rowtype;
  v_job public.subcontract_jobs%rowtype;
  v_movement public.stock_movements%rowtype;
  v_layer_count integer := 0;
  v_layer_remaining numeric := 0;
  v_layer_cost numeric := 0;
  v_consumed numeric := 0;
  v_delta_accepted numeric := 0;
  v_delta_rejected numeric := 0;
  v_unit_cost numeric := 0;
  v_new_movement_id uuid;
  v_journal_id uuid;
  v_total_received numeric := 0;
  v_total_accepted numeric := 0;
  v_total_rejected numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the subcontract receipt is required' using errcode = '22023';
  end if;
  select * into v_receipt from public.subcontract_job_receipts where id = p_receipt_id;
  if not found then raise exception 'Subcontract receipt not found' using errcode = 'P0002'; end if;

  select * into v_job from public.subcontract_jobs where id = v_receipt.subcontract_job_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode = 'P0002'; end if;
  if not private.has_permission('subcontracting.manage', v_job.branch_id)
     or not private.has_permission('inventory.move', v_job.branch_id)
     or not private.has_permission('accounting.journal.post', v_job.branch_id) then
    raise exception 'Subcontract receipt edit requires subcontracting, inventory move and journal post permissions' using errcode = '42501';
  end if;
  if v_job.status not in ('ready_to_receive', 'completed') then
    raise exception 'Only receipts on a job awaiting or having completed receipt can be edited' using errcode = '22023';
  end if;

  select * into v_receipt from public.subcontract_job_receipts where id = p_receipt_id for update;
  if not found or v_receipt.subcontract_job_id is distinct from v_job.id then
    raise exception 'Subcontract receipt not found' using errcode = 'P0002';
  end if;

  if p_received_quantity is null or p_received_quantity <= 0
     or p_accepted_quantity is null or p_accepted_quantity < 0
     or p_rejected_quantity is null or p_rejected_quantity < 0
     or abs(p_accepted_quantity + p_rejected_quantity - p_received_quantity) > 0.000001 then
    raise exception 'Received quantity must equal accepted plus rejected and stay positive' using errcode = '22023';
  end if;

  select coalesce(sum(received_quantity), 0) - v_receipt.received_quantity + p_received_quantity
    into v_total_received
  from public.subcontract_job_receipts where subcontract_job_id = v_job.id;
  if v_total_received > v_job.planned_quantity + 0.000001 then
    raise exception 'لا يمكن التعديل: إجمالي المستلم بعد التعديل % أكبر من الكمية المخططة للتعهيد %',
      v_total_received, v_job.planned_quantity using errcode = 'P0001';
  end if;
  v_unit_cost := coalesce(v_receipt.unit_cost, 0);
  if v_receipt.stock_movement_id is not null then
    select * into v_movement from public.stock_movements where id = v_receipt.stock_movement_id for update;
  end if;

  if v_movement.id is not null then
    select count(*), coalesce(sum(quantity_remaining), 0), coalesce(max(unit_cost), 0)
      into v_layer_count, v_layer_remaining, v_layer_cost
    from public.stock_cost_layers where source_movement_id = v_movement.id;
    if v_layer_count = 0 and v_movement.quantity_in > 0
       and p_accepted_quantity < v_receipt.accepted_quantity - 0.000001 then
      raise exception 'لا يمكن خفض الكمية المقبولة: طبقة تكلفة هذه الدفعة غير مرتبطة بحركتها فلا يمكن التحقق من الكمية المباعة منها؛ عاين المخزون أولاً ثم أعد المحاولة'
        using errcode = 'P0001';
    end if;
    v_consumed := greatest(v_movement.quantity_in - v_layer_remaining, 0);
    if v_layer_count > 0 and v_layer_cost > 0 then v_unit_cost := v_layer_cost; end if;
  end if;

  if p_accepted_quantity < v_consumed - 0.000001 then
    raise exception 'لا يمكن التعديل: الكمية المباعة أو المستهلكة المرتبطة بهذه الدفعة من المخزون هي % وهي أكبر من الكمية المقبولة المعدّلة %',
      v_consumed, p_accepted_quantity using errcode = 'P0001';
  end if;

  v_delta_accepted := p_accepted_quantity - v_receipt.accepted_quantity;
  v_delta_rejected := p_rejected_quantity - v_receipt.rejected_quantity;

  if v_movement.id is null and p_accepted_quantity > 0 then
    insert into public.stock_movements(
      organization_id, branch_id, warehouse_id, product_id, movement_date, movement_type,
      quantity_in, quantity_out, unit_cost, created_by, entered_quantity, unit_code,
      conversion_to_base, subcontract_job_id, subcontract_job_receipt_id
    )
    select v_job.organization_id, v_job.branch_id, v_receipt.warehouse_id, v_job.product_id,
      coalesce(v_receipt.receipt_date, current_date)::timestamptz, 'subcontract_receipt',
      p_accepted_quantity, 0, v_unit_cost, auth.uid(), p_accepted_quantity, p.base_unit,
      1, v_job.id, p_receipt_id
    from public.products p where p.id = v_job.product_id
    returning id into v_new_movement_id;
    v_movement.id := v_new_movement_id;
    v_delta_accepted := 0;
  elsif v_movement.id is not null and v_delta_accepted <> 0 then
    update public.stock_movements
       set quantity_in = quantity_in + v_delta_accepted,
           entered_quantity = entered_quantity + v_delta_accepted
     where id = v_movement.id;
    if v_layer_count > 0 then
      update public.stock_cost_layers
         set quantity_remaining = quantity_remaining + v_delta_accepted
       where source_movement_id = v_movement.id;
    elsif v_delta_accepted > 0 then
      insert into public.stock_cost_layers(
        organization_id, branch_id, warehouse_id, product_id, variant_id,
        quantity_remaining, unit_cost, layer_date, source_movement_id)
      values (v_movement.organization_id, v_movement.branch_id, v_movement.warehouse_id,
        v_movement.product_id, v_movement.variant_id, v_delta_accepted,
        v_unit_cost, v_movement.movement_date, v_movement.id);
    end if;
    v_journal_id := private.create_manufacturing_journal(
      v_job.organization_id, v_job.branch_id, current_date,
      'Subcontract receipt correction (accepted) / ' || v_job.job_number || ' — ' || trim(p_reason),
      case when v_delta_accepted > 0 then '1320' else '1310' end,
      case when v_delta_accepted > 0 then '1310' else '1320' end,
      round(abs(v_delta_accepted) * v_unit_cost, 4));
  end if;

  if v_delta_rejected <> 0 then
    perform private.create_manufacturing_journal(
      v_job.organization_id, v_job.branch_id, current_date,
      'Subcontract receipt correction (rejected) / ' || v_job.job_number || ' — ' || trim(p_reason),
      case when v_delta_rejected > 0 then '7300' else '1310' end,
      case when v_delta_rejected > 0 then '1310' else '7300' end,
      round(abs(v_delta_rejected) * coalesce(v_receipt.unit_cost, 0), 4));
  end if;

  update public.subcontract_job_receipts
     set received_quantity = p_received_quantity,
         accepted_quantity = p_accepted_quantity,
         rejected_quantity = p_rejected_quantity,
         stock_movement_id = coalesce(v_movement.id, stock_movement_id),
         notes = case when p_notes is null then notes else nullif(trim(p_notes), '') end
   where id = p_receipt_id;

  select coalesce(sum(received_quantity), 0), coalesce(sum(accepted_quantity), 0), coalesce(sum(rejected_quantity), 0)
    into v_total_received, v_total_accepted, v_total_rejected
  from public.subcontract_job_receipts where subcontract_job_id = v_job.id;

  update public.subcontract_jobs
     set received_quantity = v_total_accepted,
         status = case when v_total_received >= planned_quantity - 0.000001 then 'completed' else 'ready_to_receive' end
   where id = v_job.id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_job.organization_id, v_job.branch_id, auth.uid(), 'subcontract_receipt.edited', 'subcontract_job_receipts', p_receipt_id,
    jsonb_build_object('received_quantity', v_receipt.received_quantity, 'accepted_quantity', v_receipt.accepted_quantity, 'rejected_quantity', v_receipt.rejected_quantity),
    jsonb_build_object('received_quantity', p_received_quantity, 'accepted_quantity', p_accepted_quantity,
      'rejected_quantity', p_rejected_quantity, 'consumed_quantity', v_consumed,
      'reason', trim(p_reason), 'journal_id', v_journal_id));
  return p_receipt_id;
end;
$function$;

create or replace function public.edit_subcontract_receipt(
  p_receipt_id uuid, p_received_quantity numeric, p_accepted_quantity numeric,
  p_rejected_quantity numeric, p_reason text, p_notes text default null
) returns uuid
language sql security invoker set search_path = ''
as $function$ select private.edit_subcontract_receipt_impl($1, $2, $3, $4, $5, $6); $function$;
create or replace function private.edit_external_operation_plan_impl(
  p_operation_id uuid, p_planned_quantity numeric, p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_op public.production_operations%rowtype;
  v_branch_id uuid;
  v_org_id uuid;
  v_linked numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the external operation is required' using errcode = '22023';
  end if;
  select * into v_op from public.production_operations where id = p_operation_id for update;
  if not found then raise exception 'External operation not found' using errcode = 'P0002'; end if;
  if v_op.operation_type <> 'external' then
    raise exception 'Planned-quantity edit is available for external operations only' using errcode = '22023';
  end if;

  if v_op.subcontract_job_id is not null then
    select organization_id, branch_id into v_org_id, v_branch_id
    from public.subcontract_jobs where id = v_op.subcontract_job_id for update;
    if not found then raise exception 'Subcontract job not found' using errcode = 'P0002'; end if;
    if not private.has_permission('subcontracting.manage', v_branch_id) then
      raise exception 'Subcontracting management permission required' using errcode = '42501';
    end if;
  elsif v_op.production_order_id is not null then
    select organization_id, branch_id into v_org_id, v_branch_id
    from public.production_orders where id = v_op.production_order_id for update;
    if not found then raise exception 'Production order not found' using errcode = 'P0002'; end if;
    if not private.has_permission('production.manage', v_branch_id) then
      raise exception 'Production management permission required' using errcode = '42501';
    end if;
  else
    raise exception 'External operation has no parent order or job' using errcode = '23514';
  end if;

  if p_planned_quantity is null or p_planned_quantity <= 0 then
    raise exception 'Planned quantity must be greater than zero' using errcode = '22023';
  end if;

  -- Custody already handed to the contractor (dispatched) plus anything
  -- already returned counts as linked quantity that the plan cannot
  -- drop below.
  v_linked := greatest(
    coalesce(v_op.sent_quantity, 0),
    coalesce(v_op.completed_quantity, 0) + coalesce(v_op.rejected_quantity, 0),
    coalesce((select sum(quantity) from public.production_operation_transactions
              where production_operation_id = p_operation_id and transaction_type = 'sent'), 0));

  if p_planned_quantity < v_linked - 0.000001 then
    raise exception 'لا يمكن التعديل: الكمية المرسلة أو المستلمة المرتبطة بهذه الخدمة الخارجية هي % وهي أكبر من الكمية المخططة المعدّلة %',
      v_linked, p_planned_quantity using errcode = 'P0001';
  end if;

  update public.production_operations
     set planned_quantity = p_planned_quantity,
         status = case
           when coalesce(sent_quantity, 0) >= p_planned_quantity
            and coalesce(sent_quantity, 0) <= coalesce(completed_quantity, 0) + coalesce(rejected_quantity, 0)
           then 'completed' else 'in_progress' end
   where id = p_operation_id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_org_id, v_branch_id, auth.uid(), 'external_operation.plan_edited', 'production_operations', p_operation_id,
    jsonb_build_object('planned_quantity', v_op.planned_quantity, 'status', v_op.status),
    jsonb_build_object('planned_quantity', p_planned_quantity, 'linked_quantity', v_linked,
      'reason', trim(p_reason)));
end;
$function$;

create or replace function public.edit_external_operation_plan(
  p_operation_id uuid, p_planned_quantity numeric, p_reason text
) returns void
language sql security invoker set search_path = ''
as $function$ select private.edit_external_operation_plan_impl($1, $2, $3); $function$;

revoke all on function private.edit_production_order_plan_impl(uuid,numeric,text) from public, anon;
grant execute on function private.edit_production_order_plan_impl(uuid,numeric,text) to authenticated, service_role;
revoke all on function public.edit_production_order_plan(uuid,numeric,text) from public, anon;
grant execute on function public.edit_production_order_plan(uuid,numeric,text) to authenticated, service_role;

revoke all on function private.edit_production_receipt_impl(uuid,numeric,numeric,numeric,text,text) from public, anon;
grant execute on function private.edit_production_receipt_impl(uuid,numeric,numeric,numeric,text,text) to authenticated, service_role;
revoke all on function public.edit_production_receipt(uuid,numeric,numeric,numeric,text,text) from public, anon;
grant execute on function public.edit_production_receipt(uuid,numeric,numeric,numeric,text,text) to authenticated, service_role;

revoke all on function private.edit_subcontract_job_plan_impl(uuid,numeric,text) from public, anon;
grant execute on function private.edit_subcontract_job_plan_impl(uuid,numeric,text) to authenticated, service_role;
revoke all on function public.edit_subcontract_job_plan(uuid,numeric,text) from public, anon;
grant execute on function public.edit_subcontract_job_plan(uuid,numeric,text) to authenticated, service_role;

revoke all on function private.edit_subcontract_receipt_impl(uuid,numeric,numeric,numeric,text,text) from public, anon;
grant execute on function private.edit_subcontract_receipt_impl(uuid,numeric,numeric,numeric,text,text) to authenticated, service_role;
revoke all on function public.edit_subcontract_receipt(uuid,numeric,numeric,numeric,text,text) from public, anon;
grant execute on function public.edit_subcontract_receipt(uuid,numeric,numeric,numeric,text,text) to authenticated, service_role;

revoke all on function private.edit_external_operation_plan_impl(uuid,numeric,text) from public, anon;
grant execute on function private.edit_external_operation_plan_impl(uuid,numeric,text) to authenticated, service_role;
revoke all on function public.edit_external_operation_plan(uuid,numeric,text) from public, anon;
grant execute on function public.edit_external_operation_plan(uuid,numeric,text) to authenticated, service_role;







