-- Forward-only parity migration: production external operation dispatch/receipt guards.
-- Carries the Test-verified implementation from the earlier QA-only migrations.
-- Function replacement only; no existing operational or financial rows are modified.

create or replace function private.dispatch_external_production_operation_impl(
  p_operation_id uuid, p_quantity numeric, p_warehouse_id uuid,
  p_transaction_date date, p_notes text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $function$
declare
  v_op public.production_operations%rowtype;
  v_order public.production_orders%rowtype;
  v_previous public.production_operations%rowtype;
  v_available numeric := 0;
  v_already_sent numeric := 0;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_op from public.production_operations
   where id=p_operation_id and production_order_id is not null for update;
  if not found or v_op.operation_type <> 'external' then
    raise exception 'External production operation not found' using errcode='P0002';
  end if;
  select * into v_order from public.production_orders where id=v_op.production_order_id for update;
  if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
  if not private.has_permission('production.manage',v_order.branch_id) then
    raise exception 'Production management permission required' using errcode='42501';
  end if;
  if v_order.status <> 'ready_to_receive' then
    raise exception 'Production order must have all planned materials issued before external dispatch' using errcode='22023';
  end if;
  if exists(select 1 from public.production_receipts where production_order_id=v_order.id) then
    raise exception 'External operations cannot be dispatched after final production receipt' using errcode='22023';
  end if;
  if p_quantity is null or p_quantity <= 0 or v_op.sent_quantity+p_quantity>v_op.planned_quantity then
    raise exception 'Sent quantity exceeds the remaining planned quantity' using errcode='23514';
  end if;
  if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_order.branch_id and is_active) then
    raise exception 'Choose a valid dispatch warehouse' using errcode='22023';
  end if;
  if v_op.status='completed' then raise exception 'Operation is already completed' using errcode='22023'; end if;
  if exists(select 1 from public.production_operations prior
    where prior.production_order_id=v_order.id and prior.sequence_no<v_op.sequence_no
      and prior.status<>'completed') then
    raise exception 'Complete all previous production operations before dispatching this stage' using errcode='22023';
  end if;
  select * into v_previous from public.production_operations prior
   where prior.production_order_id=v_order.id and prior.operation_type='external'
     and prior.sequence_no<v_op.sequence_no
   order by prior.sequence_no desc limit 1;
  if found then
    if v_previous.status<>'completed' then
      raise exception 'The previous external operation must be completed first' using errcode='22023';
    end if;
    select coalesce(sum(t.quantity-t.rejected_quantity),0) into v_available
    from public.production_operation_transactions t
    where t.production_operation_id=v_previous.id and t.transaction_type='received'
      and t.warehouse_id=p_warehouse_id;
    select coalesce(sum(t.quantity),0) into v_already_sent
    from public.production_operation_transactions t
    where t.production_operation_id=v_op.id and t.transaction_type='sent'
      and t.warehouse_id=p_warehouse_id;
    if p_quantity>greatest(0,v_available-v_already_sent) then
      raise exception 'Dispatch quantity exceeds accepted output available from the previous stage in this warehouse (available %)',
        greatest(0,v_available-v_already_sent) using errcode='23514';
    end if;
  end if;
  insert into public.production_operation_transactions(
    production_operation_id,transaction_type,quantity,warehouse_id,contractor_party_id,
    transaction_date,notes,created_by
  ) values(p_operation_id,'sent',p_quantity,p_warehouse_id,v_op.contractor_party_id,
    coalesce(p_transaction_date,current_date),p_notes,auth.uid()) returning id into v_id;
  update public.production_operations set sent_quantity=sent_quantity+p_quantity,
    dispatch_warehouse_id=p_warehouse_id,status='in_progress' where id=p_operation_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_order.organization_id,v_order.branch_id,auth.uid(),'production.external_operation.sent',
    'production_operations',p_operation_id,jsonb_build_object('quantity',p_quantity,'warehouse_id',p_warehouse_id,
    'contractor_id',v_op.contractor_party_id,'previous_operation_id',v_previous.id));
  return v_id;
end;
$function$;

create or replace function private.receive_external_production_operation_impl(
  p_operation_id uuid,p_received_quantity numeric,p_rejected_quantity numeric,p_warehouse_id uuid,
  p_cost_amount numeric default null,p_currency_code text default 'EGP',p_exchange_rate numeric default 1,
  p_transaction_date date default current_date,p_notes text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $function$
declare
  v_op public.production_operations%rowtype;
  v_order public.production_orders%rowtype;
  v_total_returned numeric;
  v_accepted numeric;
  v_rejected numeric;
  v_tx uuid;
  v_cost_id uuid;
  v_cost_journal_id uuid;
  v_payable_account_id uuid;
  v_cost numeric;
  v_stage_total numeric;
  v_prev_accepted numeric;
  v_new_accepted numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_op from public.production_operations
   where id=p_operation_id and production_order_id is not null for update;
  if not found or v_op.operation_type<>'external' then
    raise exception 'External production operation not found' using errcode='P0002';
  end if;
  select * into v_order from public.production_orders where id=v_op.production_order_id for update;
  if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
  if not private.has_permission('production.manage',v_order.branch_id) then
    raise exception 'Production management permission required' using errcode='42501';
  end if;
  if v_order.status<>'ready_to_receive' then
    raise exception 'Production order is not ready for external operation receipt' using errcode='22023';
  end if;
  if exists(select 1 from public.production_receipts where production_order_id=v_order.id) then
    raise exception 'External operation receipts are closed after final production receipt' using errcode='22023';
  end if;
  if exists(select 1 from public.production_operations later
    where later.production_order_id=v_order.id and later.sequence_no>v_op.sequence_no and later.sent_quantity>0) then
    raise exception 'A later operation has already been dispatched; this receipt is no longer editable' using errcode='22023';
  end if;
  if exists(select 1 from public.production_operations prior
    where prior.production_order_id=v_order.id and prior.sequence_no<v_op.sequence_no and prior.status<>'completed') then
    raise exception 'Complete all previous production operations before receiving this stage' using errcode='22023';
  end if;
  select coalesce(sum(quantity),0) into v_total_returned
  from public.production_operation_transactions
  where production_operation_id=p_operation_id and transaction_type='received';
  if p_received_quantity is null or p_rejected_quantity is null or p_received_quantity<0
    or p_rejected_quantity<0 or p_received_quantity+p_rejected_quantity<=0
    or p_received_quantity+p_rejected_quantity>v_op.sent_quantity-v_total_returned then
    raise exception 'Received and rejected quantities exceed the outstanding dispatched quantity' using errcode='23514';
  end if;
  if p_cost_amount is null then
    if coalesce(v_op.planned_quantity,0)>0 and
      (coalesce(v_op.stage_unit_cost,0)>0 or coalesce(v_op.stage_discount,0)>0) then
      v_stage_total:=greatest(0,round(v_op.planned_quantity*v_op.stage_unit_cost-v_op.stage_discount,4));
      v_prev_accepted:=least(v_op.planned_quantity,greatest(0,coalesce(v_op.completed_quantity,0)));
      v_new_accepted:=least(v_op.planned_quantity,greatest(0,coalesce(v_op.completed_quantity,0)+p_received_quantity));
      v_cost:=greatest(0,round(v_stage_total*v_new_accepted/v_op.planned_quantity,2)
        -round(v_stage_total*v_prev_accepted/v_op.planned_quantity,2));
    else v_cost:=0; end if;
  else v_cost:=p_cost_amount; end if;
  if v_cost<0 or p_exchange_rate<=0 or length(trim(coalesce(p_currency_code,'')))<>3 then
    raise exception 'Operation service cost or currency is invalid' using errcode='22023';
  end if;
  if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_order.branch_id and is_active) then
    raise exception 'Choose a valid receiving warehouse' using errcode='22023';
  end if;
  insert into public.production_operation_transactions(
    production_operation_id,transaction_type,quantity,rejected_quantity,warehouse_id,contractor_party_id,
    cost_amount,currency_code,exchange_rate,transaction_date,notes,created_by
  ) values(p_operation_id,'received',p_received_quantity+p_rejected_quantity,p_rejected_quantity,
    p_warehouse_id,v_op.contractor_party_id,v_cost,upper(p_currency_code),p_exchange_rate,
    coalesce(p_transaction_date,current_date),p_notes,auth.uid()) returning id into v_tx;
  if v_cost>0 then
    insert into public.production_cost_entries(
      production_order_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by
    ) values(v_order.id,'outsourced_operation',v_op.name_ar||' - '||coalesce(p_notes,'خدمة تشغيل خارجية'),
      v_cost,upper(p_currency_code),p_exchange_rate,coalesce(p_transaction_date,current_date),auth.uid())
    returning id into v_cost_id;
    if v_op.contractor_party_id is not null then
      select journal_id into v_cost_journal_id from public.production_cost_entries where id=v_cost_id;
      select id into v_payable_account_id from public.chart_of_accounts
      where organization_id=v_order.organization_id and account_code='2100' and is_active and allow_posting;
      if v_payable_account_id is null then
        raise exception 'Supplier payable account 2100 is not configured' using errcode='23514';
      end if;
      update public.journal_lines set account_code='2100',account_id=v_payable_account_id,party_id=v_op.contractor_party_id
      where journal_id=v_cost_journal_id and account_code='2210' and debit=0 and credit>0;
    end if;
  end if;
  select coalesce(sum(quantity-rejected_quantity),0),coalesce(sum(rejected_quantity),0)
    into v_accepted,v_rejected from public.production_operation_transactions
  where production_operation_id=p_operation_id and transaction_type='received';
  update public.production_operations set completed_quantity=v_accepted,rejected_quantity=v_rejected,
    status=case when v_op.sent_quantity>=v_op.planned_quantity
      and v_op.sent_quantity<=v_accepted+v_rejected then 'completed' else 'in_progress' end
  where id=p_operation_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_order.organization_id,v_order.branch_id,auth.uid(),'production.external_operation.received',
    'production_operations',p_operation_id,jsonb_build_object('accepted_quantity',p_received_quantity,
    'rejected_quantity',p_rejected_quantity,'cost_amount',v_cost,
    'cost_source',case when p_cost_amount is null then 'stage_cost' else 'explicit' end,
    'currency',upper(p_currency_code),'journal_cost_entry_id',v_cost_id,'cost_journal_id',v_cost_journal_id,
    'contractor_party_id',v_op.contractor_party_id,
    'cost_credit_account_code',case when v_cost>0 and v_op.contractor_party_id is not null then '2100' else '2210' end));
  return v_tx;
end;
$function$;

revoke all on function private.dispatch_external_production_operation_impl(uuid,numeric,uuid,date,text) from public,anon;
grant execute on function private.dispatch_external_production_operation_impl(uuid,numeric,uuid,date,text) to authenticated;
revoke all on function private.receive_external_production_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) from public,anon;
grant execute on function private.receive_external_production_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) to authenticated;


create or replace function private.receive_external_production_operation_impl(
  p_operation_id uuid,p_received_quantity numeric,p_rejected_quantity numeric,p_warehouse_id uuid,
  p_cost_amount numeric default null,p_currency_code text default 'EGP',p_exchange_rate numeric default 1,
  p_transaction_date date default current_date,p_notes text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $function$
declare
  v_op public.production_operations%rowtype;
  v_order public.production_orders%rowtype;
  v_previous public.production_operations%rowtype;
  v_total_returned numeric;
  v_accepted numeric;
  v_rejected numeric;
  v_previous_accepted numeric:=0;
  v_completion_target numeric;
  v_tx uuid;
  v_cost_id uuid;
  v_cost_journal_id uuid;
  v_payable_account_id uuid;
  v_cost numeric;
  v_stage_total numeric;
  v_prev_accepted numeric;
  v_new_accepted numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_op from public.production_operations
   where id=p_operation_id and production_order_id is not null for update;
  if not found or v_op.operation_type<>'external' then
    raise exception 'External production operation not found' using errcode='P0002';
  end if;
  select * into v_order from public.production_orders where id=v_op.production_order_id for update;
  if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
  if not private.has_permission('production.manage',v_order.branch_id) then
    raise exception 'Production management permission required' using errcode='42501';
  end if;
  if v_order.status<>'ready_to_receive' then
    raise exception 'Production order is not ready for external operation receipt' using errcode='22023';
  end if;
  if exists(select 1 from public.production_receipts where production_order_id=v_order.id) then
    raise exception 'External operation receipts are closed after final production receipt' using errcode='22023';
  end if;
  if exists(select 1 from public.production_operations later
    where later.production_order_id=v_order.id and later.sequence_no>v_op.sequence_no and later.sent_quantity>0) then
    raise exception 'A later operation has already been dispatched; this receipt is no longer editable' using errcode='22023';
  end if;
  if exists(select 1 from public.production_operations prior
    where prior.production_order_id=v_order.id and prior.sequence_no<v_op.sequence_no and prior.status<>'completed') then
    raise exception 'Complete all previous production operations before receiving this stage' using errcode='22023';
  end if;
  select coalesce(sum(quantity),0) into v_total_returned from public.production_operation_transactions
   where production_operation_id=p_operation_id and transaction_type='received';
  if p_received_quantity is null or p_rejected_quantity is null or p_received_quantity<0
    or p_rejected_quantity<0 or p_received_quantity+p_rejected_quantity<=0
    or p_received_quantity+p_rejected_quantity>v_op.sent_quantity-v_total_returned then
    raise exception 'Received and rejected quantities exceed the outstanding dispatched quantity' using errcode='23514';
  end if;
  if p_cost_amount is null then
    if coalesce(v_op.planned_quantity,0)>0 and
      (coalesce(v_op.stage_unit_cost,0)>0 or coalesce(v_op.stage_discount,0)>0) then
      v_stage_total:=greatest(0,round(v_op.planned_quantity*v_op.stage_unit_cost-v_op.stage_discount,4));
      v_prev_accepted:=least(v_op.planned_quantity,greatest(0,coalesce(v_op.completed_quantity,0)));
      v_new_accepted:=least(v_op.planned_quantity,greatest(0,coalesce(v_op.completed_quantity,0)+p_received_quantity));
      v_cost:=greatest(0,round(v_stage_total*v_new_accepted/v_op.planned_quantity,2)
        -round(v_stage_total*v_prev_accepted/v_op.planned_quantity,2));
    else v_cost:=0; end if;
  else v_cost:=p_cost_amount; end if;
  if v_cost<0 or p_exchange_rate<=0 or length(trim(coalesce(p_currency_code,'')))<>3 then
    raise exception 'Operation service cost or currency is invalid' using errcode='22023';
  end if;
  if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_order.branch_id and is_active) then
    raise exception 'Choose a valid receiving warehouse' using errcode='22023';
  end if;
  insert into public.production_operation_transactions(
    production_operation_id,transaction_type,quantity,rejected_quantity,warehouse_id,contractor_party_id,
    cost_amount,currency_code,exchange_rate,transaction_date,notes,created_by
  ) values(p_operation_id,'received',p_received_quantity+p_rejected_quantity,p_rejected_quantity,
    p_warehouse_id,v_op.contractor_party_id,v_cost,upper(p_currency_code),p_exchange_rate,
    coalesce(p_transaction_date,current_date),p_notes,auth.uid()) returning id into v_tx;
  if v_cost>0 then
    insert into public.production_cost_entries(
      production_order_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by
    ) values(v_order.id,'outsourced_operation',v_op.name_ar||' - '||coalesce(p_notes,'خدمة تشغيل خارجية'),
      v_cost,upper(p_currency_code),p_exchange_rate,coalesce(p_transaction_date,current_date),auth.uid())
    returning id into v_cost_id;
    if v_op.contractor_party_id is not null then
      select journal_id into v_cost_journal_id from public.production_cost_entries where id=v_cost_id;
      select id into v_payable_account_id from public.chart_of_accounts
      where organization_id=v_order.organization_id and account_code='2100' and is_active and allow_posting;
      if v_payable_account_id is null then
        raise exception 'Supplier payable account 2100 is not configured' using errcode='23514';
      end if;
      update public.journal_lines set account_code='2100',account_id=v_payable_account_id,party_id=v_op.contractor_party_id
      where journal_id=v_cost_journal_id and account_code='2210' and debit=0 and credit>0;
    end if;
  end if;
  select coalesce(sum(quantity-rejected_quantity),0),coalesce(sum(rejected_quantity),0)
    into v_accepted,v_rejected from public.production_operation_transactions
  where production_operation_id=p_operation_id and transaction_type='received';
  select * into v_previous from public.production_operations prior
   where prior.production_order_id=v_order.id and prior.operation_type='external'
     and prior.sequence_no<v_op.sequence_no order by prior.sequence_no desc limit 1;
  if found then
    select coalesce(sum(t.quantity-t.rejected_quantity),0) into v_previous_accepted
    from public.production_operation_transactions t
    where t.production_operation_id=v_previous.id and t.transaction_type='received';
    v_completion_target:=least(v_op.planned_quantity,v_previous_accepted);
  else
    v_completion_target:=v_op.planned_quantity;
  end if;
  update public.production_operations set completed_quantity=v_accepted,rejected_quantity=v_rejected,
    status=case when v_completion_target>0 and v_op.sent_quantity>=v_completion_target
      and v_op.sent_quantity<=v_accepted+v_rejected then 'completed' else 'in_progress' end
  where id=p_operation_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_order.organization_id,v_order.branch_id,auth.uid(),'production.external_operation.received',
    'production_operations',p_operation_id,jsonb_build_object('accepted_quantity',p_received_quantity,
    'rejected_quantity',p_rejected_quantity,'cost_amount',v_cost,
    'cost_source',case when p_cost_amount is null then 'stage_cost' else 'explicit' end,
    'currency',upper(p_currency_code),'journal_cost_entry_id',v_cost_id,'cost_journal_id',v_cost_journal_id,
    'contractor_party_id',v_op.contractor_party_id,
    'cost_credit_account_code',case when v_cost>0 and v_op.contractor_party_id is not null then '2100' else '2210' end,
    'completion_target',v_completion_target));
  return v_tx;
end;
$function$;

revoke all on function private.receive_external_production_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) from public,anon;
grant execute on function private.receive_external_production_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) to authenticated;
