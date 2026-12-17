-- External operation stages: capture the agreed stage cost on the operation
-- itself and use it when receiving so the received share is added to the
-- parent production order (production_cost_entries) or subcontract job
-- (subcontract_job_costs) cost ledger. The existing cost-entry journal,
-- WIP/contractor payable routing, quantity and custody rules are unchanged.
--
-- Stage cost is stored as planned unit cost / discount / currency / exchange
-- rate, matching the fields already entered on the receipt form. When a
-- receipt is recorded without an explicit p_cost_amount (null), the database
-- derives the current batch share from the stage cost and the cumulative
-- accepted quantity, so direct RPC callers cannot omit the stage cost.

alter table public.production_operations
  add column if not exists stage_unit_cost numeric not null default 0 check (stage_unit_cost >= 0),
  add column if not exists stage_discount numeric not null default 0 check (stage_discount >= 0),
  add column if not exists stage_currency_code char(3) not null default 'EGP',
  add column if not exists stage_exchange_rate numeric not null default 1 check (stage_exchange_rate > 0);

drop function if exists public.create_external_production_operation(uuid,text,text,text,integer,numeric,uuid,text);
drop function if exists private.create_external_production_operation_impl(uuid,text,text,text,integer,numeric,uuid,text);
drop function if exists public.create_external_subcontract_operation(uuid,text,text,text,integer,numeric,uuid,text);
drop function if exists private.create_external_subcontract_operation_impl(uuid,text,text,text,integer,numeric,uuid,text);

create or replace function private.create_external_production_operation_impl(
  p_order_id uuid,p_operation_code text,p_name_ar text,p_name_en text,p_sequence_no integer,
  p_planned_quantity numeric,p_contractor_party_id uuid,p_service_notes text default null,
  p_stage_unit_cost numeric default 0,p_stage_discount numeric default 0,
  p_stage_currency_code text default 'EGP',p_stage_exchange_rate numeric default 1
)
returns uuid language plpgsql security definer set search_path='' as $function$
declare
  v_order public.production_orders%rowtype;
  v_party public.parties%rowtype;
  v_id uuid;
  v_unit_cost numeric := coalesce(p_stage_unit_cost,0);
  v_discount numeric := coalesce(p_stage_discount,0);
  v_currency text := upper(trim(coalesce(p_stage_currency_code,'')));
  v_rate numeric := coalesce(p_stage_exchange_rate,1);
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_order from public.production_orders where id=p_order_id for update;
  if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
  if not private.has_permission('production.manage',v_order.branch_id) then raise exception 'Production management permission required' using errcode='42501'; end if;
  if v_order.status not in ('draft','released','in_progress') or exists(select 1 from public.production_receipts where production_order_id=p_order_id) then raise exception 'Operations cannot be added after final production receipt' using errcode='22023'; end if;
  select * into v_party from public.parties where id=p_contractor_party_id and organization_id=v_order.organization_id and is_active and party_kind='subcontractor';
  if not found then raise exception 'Choose an active factory/workshop in this organization' using errcode='22023'; end if;
  if nullif(trim(p_operation_code),'') is null or nullif(trim(p_name_ar),'') is null or p_sequence_no<=0 or p_planned_quantity<=0 or p_planned_quantity>v_order.planned_quantity then
    raise exception 'Operation details or planned quantity are invalid' using errcode='22023'; end if;
  if v_unit_cost<0 or v_discount<0 or v_discount>p_planned_quantity*v_unit_cost+0.000001
     or v_rate<=0 or length(v_currency)<>3 then
    raise exception 'Stage cost details or currency are invalid' using errcode='22023'; end if;
  if exists(select 1 from public.production_operations where production_order_id=p_order_id and sequence_no=p_sequence_no) then raise exception 'Operation sequence number already exists' using errcode='23505'; end if;
  insert into public.production_operations(production_order_id,operation_code,name_ar,name_en,sequence_no,planned_quantity,completed_quantity,status,operation_type,contractor_party_id,service_notes,stage_unit_cost,stage_discount,stage_currency_code,stage_exchange_rate)
  values(p_order_id,trim(p_operation_code),trim(p_name_ar),nullif(trim(p_name_en),''),p_sequence_no,p_planned_quantity,0,'pending','external',p_contractor_party_id,nullif(trim(p_service_notes),''),v_unit_cost,v_discount,v_currency,v_rate) returning id into v_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_order.organization_id,v_order.branch_id,auth.uid(),'production.external_operation.created','production_operations',v_id,jsonb_build_object('operation_code',p_operation_code,'contractor_id',p_contractor_party_id,'planned_quantity',p_planned_quantity,'stage_unit_cost',v_unit_cost,'stage_discount',v_discount,'stage_currency_code',v_currency,'stage_exchange_rate',v_rate));
  return v_id;
end;$function$;

create or replace function private.create_external_subcontract_operation_impl(
  p_job_id uuid,p_operation_code text,p_name_ar text,p_name_en text,
  p_sequence_no integer,p_planned_quantity numeric,p_contractor_party_id uuid,
  p_service_notes text default null,
  p_stage_unit_cost numeric default 0,p_stage_discount numeric default 0,
  p_stage_currency_code text default 'EGP',p_stage_exchange_rate numeric default 1
) returns uuid
language plpgsql security definer set search_path=''
as $function$
declare
  v_job public.subcontract_jobs%rowtype;
  v_party public.parties%rowtype;
  v_id uuid;
  v_unit_cost numeric := coalesce(p_stage_unit_cost,0);
  v_discount numeric := coalesce(p_stage_discount,0);
  v_currency text := upper(trim(coalesce(p_stage_currency_code,'')));
  v_rate numeric := coalesce(p_stage_exchange_rate,1);
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_job from public.subcontract_jobs where id=p_job_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
  if not private.has_permission('subcontracting.manage',v_job.branch_id) then
    raise exception 'Subcontracting management permission required' using errcode='42501';
  end if;
  if v_job.status not in ('draft','in_progress') or exists(
    select 1 from public.subcontract_job_receipts where subcontract_job_id=p_job_id
  ) then raise exception 'External stages cannot be added after output receipt' using errcode='22023'; end if;
  select * into v_party from public.parties
    where id=p_contractor_party_id and organization_id=v_job.organization_id
      and is_active and party_kind='subcontractor';
  if not found then raise exception 'Choose an active factory/workshop in this organization' using errcode='22023'; end if;
  if nullif(trim(p_operation_code),'') is null or nullif(trim(p_name_ar),'') is null
    or p_sequence_no<=0 or p_planned_quantity<=0 or p_planned_quantity>v_job.planned_quantity then
    raise exception 'External operation details or quantity are invalid' using errcode='22023';
  end if;
  if v_unit_cost<0 or v_discount<0 or v_discount>p_planned_quantity*v_unit_cost+0.000001
     or v_rate<=0 or length(v_currency)<>3 then
    raise exception 'Stage cost details or currency are invalid' using errcode='22023';
  end if;
  if exists(select 1 from public.production_operations where subcontract_job_id=p_job_id and sequence_no=p_sequence_no) then
    raise exception 'Operation sequence number already exists' using errcode='23505';
  end if;
  insert into public.production_operations(
    subcontract_job_id,operation_code,name_ar,name_en,sequence_no,planned_quantity,
    completed_quantity,status,operation_type,contractor_party_id,service_notes,
    stage_unit_cost,stage_discount,stage_currency_code,stage_exchange_rate
  ) values(
    p_job_id,trim(p_operation_code),trim(p_name_ar),nullif(trim(p_name_en),''),p_sequence_no,
    p_planned_quantity,0,'pending','external',p_contractor_party_id,nullif(trim(p_service_notes),''),
    v_unit_cost,v_discount,v_currency,v_rate
  ) returning id into v_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontracting.external_operation.created',
    'production_operations',v_id,jsonb_build_object('job_id',p_job_id,'operation_code',p_operation_code,
      'contractor_id',p_contractor_party_id,'planned_quantity',p_planned_quantity,
      'stage_unit_cost',v_unit_cost,'stage_discount',v_discount,
      'stage_currency_code',v_currency,'stage_exchange_rate',v_rate));
  return v_id;
end;
$function$;

create or replace function public.create_external_production_operation(
  p_order_id uuid,p_operation_code text,p_name_ar text,p_name_en text,p_sequence_no integer,
  p_planned_quantity numeric,p_contractor_party_id uuid,p_service_notes text default null,
  p_stage_unit_cost numeric default 0,p_stage_discount numeric default 0,
  p_stage_currency_code text default 'EGP',p_stage_exchange_rate numeric default 1
) returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.create_external_production_operation_impl($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12); $function$;

create or replace function public.create_external_subcontract_operation(
  p_job_id uuid,p_operation_code text,p_name_ar text,p_name_en text,p_sequence_no integer,
  p_planned_quantity numeric,p_contractor_party_id uuid,p_service_notes text default null,
  p_stage_unit_cost numeric default 0,p_stage_discount numeric default 0,
  p_stage_currency_code text default 'EGP',p_stage_exchange_rate numeric default 1
) returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.create_external_subcontract_operation_impl($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12); $function$;

create or replace function private.receive_subcontract_external_operation_impl(
  p_operation_id uuid,
  p_received_quantity numeric,
  p_rejected_quantity numeric,
  p_warehouse_id uuid,
  p_cost_amount numeric default null,
  p_currency_code text default 'EGP',
  p_exchange_rate numeric default 1,
  p_transaction_date date default current_date,
  p_notes text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_op public.production_operations%rowtype;
  v_job public.subcontract_jobs%rowtype;
  v_sent numeric;
  v_returned numeric;
  v_tx uuid;
  v_cost_id uuid;
  v_cost_journal_id uuid;
  v_payable_account_id uuid;
  v_cost numeric;
  v_stage_total numeric;
  v_prev_accepted numeric;
  v_new_accepted numeric;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  select * into v_op
  from public.production_operations
  where id = p_operation_id
  for update;

  if not found or v_op.operation_type <> 'external' or v_op.subcontract_job_id is null then
    raise exception 'Subcontract external operation not found' using errcode='P0002';
  end if;

  select * into v_job
  from public.subcontract_jobs
  where id = v_op.subcontract_job_id
  for update;

  if not found then
    raise exception 'Subcontract job not found' using errcode='P0002';
  end if;
  if not private.has_permission('subcontracting.manage', v_job.branch_id) then
    raise exception 'Subcontracting management permission required' using errcode='42501';
  end if;

  select coalesce(sum(quantity), 0)
  into v_sent
  from public.production_operation_transactions
  where production_operation_id = p_operation_id and transaction_type = 'sent';

  select coalesce(sum(quantity), 0)
  into v_returned
  from public.production_operation_transactions
  where production_operation_id = p_operation_id and transaction_type = 'received';

  if p_received_quantity is null or p_rejected_quantity is null
     or p_received_quantity < 0 or p_rejected_quantity < 0
     or p_received_quantity + p_rejected_quantity <= 0
     or p_received_quantity + p_rejected_quantity > v_sent - v_returned then
    raise exception 'Returned quantity exceeds outstanding dispatched quantity' using errcode='23514';
  end if;

  if p_cost_amount is null then
    if coalesce(v_op.planned_quantity,0) > 0
       and (coalesce(v_op.stage_unit_cost,0) > 0 or coalesce(v_op.stage_discount,0) > 0) then
      v_stage_total := greatest(0, round(v_op.planned_quantity * v_op.stage_unit_cost - v_op.stage_discount, 4));
      v_prev_accepted := least(v_op.planned_quantity, greatest(0, coalesce(v_op.completed_quantity,0)));
      v_new_accepted := least(v_op.planned_quantity, greatest(0, coalesce(v_op.completed_quantity,0) + p_received_quantity));
      v_cost := greatest(0,
        round(v_stage_total * v_new_accepted / v_op.planned_quantity, 2)
        - round(v_stage_total * v_prev_accepted / v_op.planned_quantity, 2));
    else
      v_cost := 0;
    end if;
  else
    v_cost := p_cost_amount;
  end if;

  if v_cost < 0
     or p_exchange_rate is null or p_exchange_rate <= 0
     or length(trim(coalesce(p_currency_code, ''))) <> 3 then
    raise exception 'Service cost or currency is invalid' using errcode='22023';
  end if;
  if p_warehouse_id is null or not exists (
    select 1 from public.warehouses
    where id = p_warehouse_id and branch_id = v_job.branch_id and is_active
  ) then
    raise exception 'Choose a valid receiving warehouse' using errcode='22023';
  end if;

  insert into public.production_operation_transactions (
    production_operation_id, transaction_type, quantity, rejected_quantity,
    warehouse_id, contractor_party_id, cost_amount, currency_code,
    exchange_rate, transaction_date, notes, created_by
  ) values (
    p_operation_id, 'received', p_received_quantity + p_rejected_quantity,
    p_rejected_quantity, p_warehouse_id, v_op.contractor_party_id,
    v_cost, upper(p_currency_code), p_exchange_rate,
    coalesce(p_transaction_date, current_date), p_notes, auth.uid()
  ) returning id into v_tx;

  insert into public.subcontract_operation_custody_transactions (
    organization_id, branch_id, subcontract_job_id, production_operation_id,
    operation_transaction_id, movement_type, product_id,
    source_party_id, destination_warehouse_id, quantity,
    accepted_quantity, rejected_quantity, transaction_date, notes, created_by
  ) values (
    v_job.organization_id, v_job.branch_id, v_job.id, v_op.id,
    v_tx, 'receipt', v_job.product_id,
    v_op.contractor_party_id, p_warehouse_id,
    p_received_quantity + p_rejected_quantity,
    p_received_quantity, p_rejected_quantity,
    coalesce(p_transaction_date, current_date), p_notes, auth.uid()
  );

  if v_cost > 0 then
    insert into public.subcontract_job_costs (
      subcontract_job_id, cost_type, description, amount,
      currency_code, exchange_rate, cost_date, created_by
    ) values (
      v_job.id, 'outsourced_operation',
      v_op.name_ar || ' - ' || coalesce(p_notes, 'خدمة تشغيل خارجية'),
      v_cost, upper(p_currency_code), p_exchange_rate,
      coalesce(p_transaction_date, current_date), auth.uid()
    ) returning id into v_cost_id;

    -- The cost trigger posted Dr 1310 / Cr 2210 without a party. When the
    -- operation names its contractor, the service is owed to that
    -- contractor: redirect the credit line to 2100 attributed to them.
    if v_op.contractor_party_id is not null then
      select journal_id into v_cost_journal_id
      from public.subcontract_job_costs
      where id = v_cost_id;
      select id into v_payable_account_id
      from public.chart_of_accounts
      where organization_id = v_job.organization_id
        and account_code = '2100' and is_active and allow_posting;
      if v_payable_account_id is null then
        raise exception 'Supplier payable account 2100 is not configured' using errcode='23514';
      end if;
      update public.journal_lines
      set account_code = '2100',
          account_id = v_payable_account_id,
          party_id = v_op.contractor_party_id
      where journal_id = v_cost_journal_id
        and account_code = '2210' and debit = 0 and credit > 0;
    end if;
  end if;

  select
    coalesce(sum(quantity - rejected_quantity), 0),
    coalesce(sum(rejected_quantity), 0)
  into v_returned, v_sent
  from public.production_operation_transactions
  where production_operation_id = p_operation_id and transaction_type = 'received';

  update public.production_operations
  set completed_quantity = v_returned,
      rejected_quantity = v_sent,
      status = case
        when sent_quantity >= planned_quantity
         and sent_quantity <= v_returned + v_sent then 'completed'
        else 'in_progress'
      end
  where id = p_operation_id;

  insert into public.audit_log (
    organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data
  ) values (
    v_job.organization_id, v_job.branch_id, auth.uid(),
    'subcontracting.external_operation.received',
    'production_operations', p_operation_id,
    jsonb_build_object(
      'accepted_quantity', p_received_quantity,
      'rejected_quantity', p_rejected_quantity,
      'cost_amount', v_cost,
      'cost_source', case when p_cost_amount is null then 'stage_cost' else 'explicit' end,
      'currency', upper(p_currency_code),
      'job_cost_id', v_cost_id,
      'cost_journal_id', v_cost_journal_id,
      'contractor_party_id', v_op.contractor_party_id,
      'cost_credit_account_code', case
        when v_cost > 0 and v_op.contractor_party_id is not null then '2100'
        else '2210' end,
      'custody_transaction_id', v_tx,
      'destination_warehouse_id', p_warehouse_id
    )
  );

  return v_tx;
end;
$function$;

create or replace function private.receive_external_production_operation_impl(
  p_operation_id uuid,p_received_quantity numeric,p_rejected_quantity numeric,p_warehouse_id uuid,
  p_cost_amount numeric default null,p_currency_code text default 'EGP',p_exchange_rate numeric default 1,
  p_transaction_date date default current_date,p_notes text default null
)
returns uuid language plpgsql security definer set search_path='' as $function$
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
  select * into v_op from public.production_operations where id=p_operation_id for update;
  if not found or v_op.operation_type<>'external' then raise exception 'External production operation not found' using errcode='P0002'; end if;
  select * into v_order from public.production_orders where id=v_op.production_order_id for update;
  if not private.has_permission('production.manage',v_order.branch_id) then raise exception 'Production management permission required' using errcode='42501'; end if;
  select coalesce(sum(quantity),0) into v_total_returned from public.production_operation_transactions where production_operation_id=p_operation_id and transaction_type='received';
  if p_received_quantity<0 or p_rejected_quantity<0 or p_received_quantity+p_rejected_quantity<=0 or p_received_quantity+p_rejected_quantity>v_op.sent_quantity-v_total_returned then
   raise exception 'Received and rejected quantities exceed the outstanding dispatched quantity' using errcode='23514'; end if;
  if p_cost_amount is null then
    if coalesce(v_op.planned_quantity,0)>0 and (coalesce(v_op.stage_unit_cost,0)>0 or coalesce(v_op.stage_discount,0)>0) then
      v_stage_total:=greatest(0,round(v_op.planned_quantity*v_op.stage_unit_cost-v_op.stage_discount,4));
      v_prev_accepted:=least(v_op.planned_quantity,greatest(0,coalesce(v_op.completed_quantity,0)));
      v_new_accepted:=least(v_op.planned_quantity,greatest(0,coalesce(v_op.completed_quantity,0)+p_received_quantity));
      v_cost:=greatest(0,round(v_stage_total*v_new_accepted/v_op.planned_quantity,2)-round(v_stage_total*v_prev_accepted/v_op.planned_quantity,2));
    else
      v_cost:=0;
    end if;
  else
    v_cost:=p_cost_amount;
  end if;
  if v_cost<0 or p_exchange_rate<=0 or length(trim(coalesce(p_currency_code,'')))<>3 then raise exception 'Operation service cost or currency is invalid' using errcode='22023'; end if;
  if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_order.branch_id and is_active) then raise exception 'Choose a valid receiving warehouse' using errcode='22023'; end if;
  insert into public.production_operation_transactions(production_operation_id,transaction_type,quantity,rejected_quantity,warehouse_id,contractor_party_id,cost_amount,currency_code,exchange_rate,transaction_date,notes,created_by)
  values(p_operation_id,'received',p_received_quantity+p_rejected_quantity,p_rejected_quantity,p_warehouse_id,v_op.contractor_party_id,v_cost,upper(p_currency_code),p_exchange_rate,coalesce(p_transaction_date,current_date),p_notes,auth.uid()) returning id into v_tx;
  if v_cost>0 then
    insert into public.production_cost_entries(production_order_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by)
    values(v_order.id,'outsourced_operation',v_op.name_ar||' - '||coalesce(p_notes,'خدمة تشغيل خارجية'),v_cost,upper(p_currency_code),p_exchange_rate,coalesce(p_transaction_date,current_date),auth.uid()) returning id into v_cost_id;
    if v_op.contractor_party_id is not null then
      select journal_id into v_cost_journal_id from public.production_cost_entries where id=v_cost_id;
      select id into v_payable_account_id from public.chart_of_accounts where organization_id=v_order.organization_id and account_code='2100' and is_active and allow_posting;
      if v_payable_account_id is null then raise exception 'Supplier payable account 2100 is not configured' using errcode='23514'; end if;
      update public.journal_lines set account_code='2100',account_id=v_payable_account_id,party_id=v_op.contractor_party_id where journal_id=v_cost_journal_id and account_code='2210' and debit=0 and credit>0;
    end if;
  end if;
  select coalesce(sum(quantity-rejected_quantity),0),coalesce(sum(rejected_quantity),0) into v_accepted,v_rejected
  from public.production_operation_transactions where production_operation_id=p_operation_id and transaction_type='received';
  update public.production_operations set completed_quantity=v_accepted,rejected_quantity=v_rejected,
   status=case when v_op.sent_quantity>=v_op.planned_quantity and v_op.sent_quantity<=v_accepted+v_rejected then 'completed' else 'in_progress' end
  where id=p_operation_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_order.organization_id,v_order.branch_id,auth.uid(),'production.external_operation.received','production_operations',p_operation_id,
  jsonb_build_object('accepted_quantity',p_received_quantity,'rejected_quantity',p_rejected_quantity,'cost_amount',v_cost,'cost_source',case when p_cost_amount is null then 'stage_cost' else 'explicit' end,'currency',upper(p_currency_code),'journal_cost_entry_id',v_cost_id,'cost_journal_id',v_cost_journal_id,'contractor_party_id',v_op.contractor_party_id,'cost_credit_account_code',case when v_cost>0 and v_op.contractor_party_id is not null then '2100' else '2210' end));
  return v_tx;
end;$function$;

create or replace function public.receive_subcontract_external_operation(
  p_operation_id uuid,p_received_quantity numeric,p_rejected_quantity numeric,p_warehouse_id uuid,
  p_cost_amount numeric default null,p_currency_code text default 'EGP',p_exchange_rate numeric default 1,
  p_transaction_date date default current_date,p_notes text default null
) returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.receive_subcontract_external_operation_impl($1,$2,$3,$4,$5,$6,$7,$8,$9); $function$;

create or replace function public.receive_external_production_operation(
  p_operation_id uuid,p_received_quantity numeric,p_rejected_quantity numeric,p_warehouse_id uuid,
  p_cost_amount numeric default null,p_currency_code text default 'EGP',p_exchange_rate numeric default 1,
  p_transaction_date date default current_date,p_notes text default null
) returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.receive_external_production_operation_impl($1,$2,$3,$4,$5,$6,$7,$8,$9); $function$;

revoke all on function private.create_external_production_operation_impl(uuid,text,text,text,integer,numeric,uuid,text,numeric,numeric,text,numeric) from public,anon,authenticated;
revoke all on function private.create_external_subcontract_operation_impl(uuid,text,text,text,integer,numeric,uuid,text,numeric,numeric,text,numeric) from public,anon,authenticated;
revoke all on function public.create_external_production_operation(uuid,text,text,text,integer,numeric,uuid,text,numeric,numeric,text,numeric) from public,anon,authenticated;
revoke all on function public.create_external_subcontract_operation(uuid,text,text,text,integer,numeric,uuid,text,numeric,numeric,text,numeric) from public,anon,authenticated;
grant execute on function private.create_external_production_operation_impl(uuid,text,text,text,integer,numeric,uuid,text,numeric,numeric,text,numeric) to authenticated;
grant execute on function private.create_external_subcontract_operation_impl(uuid,text,text,text,integer,numeric,uuid,text,numeric,numeric,text,numeric) to authenticated;
grant execute on function public.create_external_production_operation(uuid,text,text,text,integer,numeric,uuid,text,numeric,numeric,text,numeric) to authenticated;
grant execute on function public.create_external_subcontract_operation(uuid,text,text,text,integer,numeric,uuid,text,numeric,numeric,text,numeric) to authenticated;

revoke all on function private.receive_subcontract_external_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) from public, anon, authenticated;
revoke all on function private.receive_external_production_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) from public, anon, authenticated;
revoke all on function public.receive_subcontract_external_operation(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) from public, anon, authenticated;
revoke all on function public.receive_external_production_operation(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) from public, anon, authenticated;
grant execute on function private.receive_subcontract_external_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) to authenticated;
grant execute on function private.receive_external_production_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) to authenticated;
grant execute on function public.receive_subcontract_external_operation(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) to authenticated;
grant execute on function public.receive_external_production_operation(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) to authenticated;
