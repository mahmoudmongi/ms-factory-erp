-- MS Factory ERP: external-operation service cost goes to the contractor.
-- When a subcontract / production external operation is received with a
-- cost amount, the cost journal posted by the existing trigger is
-- Dr 1310 (WIP) / Cr 2210 (general manufacturing-cost accrual, without a
-- party). The contractor who performed the service (embroidery by
-- شكري اسعد, manufacturing by مصنع MS Factory, ...) must instead carry
-- that payable: the credit line of the cost journal is redirected to
-- account 2100 (suppliers) with party_id = contractor_party_id, so the
-- cost enters the contractor's payable balance and statement. Amounts,
-- quantities, custody and permissions are unchanged, and the 2210
-- fallback is kept when the operation has no contractor. Do not also
-- enter a separate purchase invoice for the same service.

create or replace function private.receive_subcontract_external_operation_impl(
  p_operation_id uuid,
  p_received_quantity numeric,
  p_rejected_quantity numeric,
  p_warehouse_id uuid,
  p_cost_amount numeric,
  p_currency_code text,
  p_exchange_rate numeric,
  p_transaction_date date,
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
  if p_cost_amount is null or p_cost_amount < 0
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
    p_cost_amount, upper(p_currency_code), p_exchange_rate,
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

  if p_cost_amount > 0 then
    insert into public.subcontract_job_costs (
      subcontract_job_id, cost_type, description, amount,
      currency_code, exchange_rate, cost_date, created_by
    ) values (
      v_job.id, 'outsourced_operation',
      v_op.name_ar || ' - ' || coalesce(p_notes, 'خدمة تشغيل خارجية'),
      p_cost_amount, upper(p_currency_code), p_exchange_rate,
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
      'cost_amount', p_cost_amount,
      'currency', upper(p_currency_code),
      'job_cost_id', v_cost_id,
      'cost_journal_id', v_cost_journal_id,
      'contractor_party_id', v_op.contractor_party_id,
      'cost_credit_account_code', case
        when p_cost_amount > 0 and v_op.contractor_party_id is not null then '2100'
        else '2210' end,
      'custody_transaction_id', v_tx,
      'destination_warehouse_id', p_warehouse_id
    )
  );

  return v_tx;
end;
$function$;

create or replace function private.receive_external_production_operation_impl(p_operation_id uuid,p_received_quantity numeric,p_rejected_quantity numeric,p_warehouse_id uuid,p_cost_amount numeric,p_currency_code text,p_exchange_rate numeric,p_transaction_date date,p_notes text default null)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_op public.production_operations%rowtype; v_order public.production_orders%rowtype; v_total_returned numeric; v_accepted numeric; v_rejected numeric; v_tx uuid; v_cost_id uuid; v_cost_journal_id uuid; v_payable_account_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_op from public.production_operations where id=p_operation_id for update;
 if not found or v_op.operation_type<>'external' then raise exception 'External production operation not found' using errcode='P0002'; end if;
 select * into v_order from public.production_orders where id=v_op.production_order_id for update;
 if not private.has_permission('production.manage',v_order.branch_id) then raise exception 'Production management permission required' using errcode='42501'; end if;
 select coalesce(sum(quantity),0) into v_total_returned from public.production_operation_transactions where production_operation_id=p_operation_id and transaction_type='received';
 if p_received_quantity<0 or p_rejected_quantity<0 or p_received_quantity+p_rejected_quantity<=0 or p_received_quantity+p_rejected_quantity>v_op.sent_quantity-v_total_returned then
  raise exception 'Received and rejected quantities exceed the outstanding dispatched quantity' using errcode='23514'; end if;
 if p_cost_amount<0 or p_exchange_rate<=0 or length(trim(coalesce(p_currency_code,'')))<>3 then raise exception 'Operation service cost or currency is invalid' using errcode='22023'; end if;
 if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_order.branch_id and is_active) then raise exception 'Choose a valid receiving warehouse' using errcode='22023'; end if;
 insert into public.production_operation_transactions(production_operation_id,transaction_type,quantity,rejected_quantity,warehouse_id,contractor_party_id,cost_amount,currency_code,exchange_rate,transaction_date,notes,created_by)
 values(p_operation_id,'received',p_received_quantity+p_rejected_quantity,p_rejected_quantity,p_warehouse_id,v_op.contractor_party_id,p_cost_amount,upper(p_currency_code),p_exchange_rate,coalesce(p_transaction_date,current_date),p_notes,auth.uid()) returning id into v_tx;
 if p_cost_amount>0 then
  insert into public.production_cost_entries(production_order_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by)
  values(v_order.id,'outsourced_operation',v_op.name_ar||' - '||coalesce(p_notes,'خدمة تشغيل خارجية'),p_cost_amount,upper(p_currency_code),p_exchange_rate,coalesce(p_transaction_date,current_date),auth.uid()) returning id into v_cost_id;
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
 jsonb_build_object('accepted_quantity',p_received_quantity,'rejected_quantity',p_rejected_quantity,'cost_amount',p_cost_amount,'currency',upper(p_currency_code),'journal_cost_entry_id',v_cost_id,'cost_journal_id',v_cost_journal_id,'contractor_party_id',v_op.contractor_party_id,'cost_credit_account_code',case when p_cost_amount>0 and v_op.contractor_party_id is not null then '2100' else '2210' end));
 return v_tx;
end;$function$;

revoke all on function private.receive_subcontract_external_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) from public, anon, authenticated;
revoke all on function private.receive_external_production_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) from public, anon, authenticated;
grant execute on function private.receive_subcontract_external_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) to authenticated;
grant execute on function private.receive_external_production_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) to authenticated;
