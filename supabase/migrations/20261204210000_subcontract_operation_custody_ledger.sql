-- MS Factory ERP: immutable custody ledger for external operations inside subcontract jobs.
-- This migration depends on 20261204200000_subcontract_job_external_operations.sql.
-- Source only until validated in an isolated database and explicitly approved for production.

begin;

create table if not exists public.subcontract_operation_custody_transactions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  subcontract_job_id uuid not null references public.subcontract_jobs(id) on delete restrict,
  production_operation_id uuid not null references public.production_operations(id) on delete restrict,
  operation_transaction_id uuid not null unique
    references public.production_operation_transactions(id) on delete restrict,
  movement_type text not null check (movement_type in ('dispatch','receipt')),
  product_id uuid not null references public.products(id),
  source_party_id uuid references public.parties(id),
  source_warehouse_id uuid references public.warehouses(id),
  destination_party_id uuid references public.parties(id),
  destination_warehouse_id uuid references public.warehouses(id),
  quantity numeric(20,4) not null check (quantity > 0),
  accepted_quantity numeric(20,4) not null default 0 check (accepted_quantity >= 0),
  rejected_quantity numeric(20,4) not null default 0 check (rejected_quantity >= 0),
  transaction_date date not null default current_date,
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check (
    (source_party_id is not null and source_warehouse_id is null)
    or (source_party_id is null and source_warehouse_id is not null)
  ),
  check (
    (destination_party_id is not null and destination_warehouse_id is null)
    or (destination_party_id is null and destination_warehouse_id is not null)
  ),
  check (
    (movement_type = 'dispatch'
      and destination_party_id is not null
      and destination_warehouse_id is null
      and accepted_quantity = quantity
      and rejected_quantity = 0)
    or
    (movement_type = 'receipt'
      and source_party_id is not null
      and source_warehouse_id is null
      and destination_party_id is null
      and destination_warehouse_id is not null
      and accepted_quantity + rejected_quantity = quantity)
  )
);

create index if not exists subcontract_operation_custody_job_date_idx
  on public.subcontract_operation_custody_transactions(subcontract_job_id, transaction_date desc, created_at desc);
create index if not exists subcontract_operation_custody_operation_idx
  on public.subcontract_operation_custody_transactions(production_operation_id, transaction_date desc);
create index if not exists subcontract_operation_custody_source_warehouse_idx
  on public.subcontract_operation_custody_transactions(source_warehouse_id)
  where source_warehouse_id is not null;
create index if not exists subcontract_operation_custody_destination_warehouse_idx
  on public.subcontract_operation_custody_transactions(destination_warehouse_id)
  where destination_warehouse_id is not null;

alter table public.subcontract_operation_custody_transactions enable row level security;
create policy subcontract_operation_custody_transactions_select
  on public.subcontract_operation_custody_transactions
  for select to authenticated
  using (
    private.has_any_permission(
      array['subcontracting.view','subcontracting.manage'],
      branch_id
    )
  );

-- The ledger is append-only for authenticated clients. Writes happen only inside
-- the SECURITY DEFINER RPCs below, with branch and workflow checks.
revoke all on public.subcontract_operation_custody_transactions from public, anon, authenticated;
grant select on public.subcontract_operation_custody_transactions to authenticated;

create or replace function private.dispatch_subcontract_external_operation_impl(
  p_operation_id uuid,
  p_quantity numeric,
  p_warehouse_id uuid,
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
  v_prior public.production_operations%rowtype;
  v_has_prior boolean := false;
  v_available numeric := 0;
  v_tx uuid;
  v_source_party_id uuid;
  v_source_warehouse_id uuid;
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

  -- Serialize every custody change for this subcontract job.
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
  if v_job.status not in ('in_progress','ready_to_receive') then
    raise exception 'Subcontract job is not open for external processing' using errcode='22023';
  end if;
  if p_quantity is null or p_quantity <= 0
     or v_op.sent_quantity + p_quantity > v_op.planned_quantity then
    raise exception 'Sent quantity exceeds remaining planned quantity' using errcode='23514';
  end if;

  select * into v_prior
  from public.production_operations
  where subcontract_job_id = v_job.id
    and sequence_no < v_op.sequence_no
  order by sequence_no desc
  limit 1
  for update;
  v_has_prior := found;

  if exists (
    select 1
    from public.production_operations prior
    where prior.subcontract_job_id = v_job.id
      and prior.sequence_no < v_op.sequence_no
      and prior.status <> 'completed'
  ) then
    raise exception 'Complete the previous external operation stage before dispatching this stage' using errcode='22023';
  end if;

  if v_has_prior then
    if p_warehouse_id is null or not exists (
      select 1 from public.warehouses
      where id = p_warehouse_id and branch_id = v_job.branch_id and is_active
    ) then
      raise exception 'Choose the warehouse holding the accepted output from the previous stage' using errcode='22023';
    end if;

    if v_op.sent_quantity + p_quantity > v_prior.completed_quantity then
      raise exception 'Dispatch quantity exceeds accepted output from the previous stage' using errcode='23514';
    end if;

    -- Only accepted output from the immediately preceding stage, physically
    -- received into this warehouse, can feed the current stage.
    select
      coalesce(sum(accepted_quantity) filter (
        where movement_type = 'receipt'
          and production_operation_id = v_prior.id
          and destination_warehouse_id = p_warehouse_id
      ), 0)
      -
      coalesce(sum(quantity) filter (
        where movement_type = 'dispatch'
          and production_operation_id = p_operation_id
          and source_warehouse_id = p_warehouse_id
      ), 0)
    into v_available
    from public.subcontract_operation_custody_transactions
    where subcontract_job_id = v_job.id
      and (
        (movement_type = 'receipt' and production_operation_id = v_prior.id)
        or
        (movement_type = 'dispatch' and production_operation_id = p_operation_id)
      );

    if v_available < p_quantity then
      raise exception 'The selected warehouse does not hold enough accepted output from the previous stage (available %, requested %)',
        v_available, p_quantity using errcode='23514';
    end if;

    v_source_warehouse_id := p_warehouse_id;
  else
    -- The first external stage receives the semi-finished output directly
    -- from the primary subcontractor; no company warehouse is implied.
    v_source_party_id := v_job.subcontractor_id;
    if p_warehouse_id is not null then
      raise exception 'The first subcontract stage transfers directly from the primary subcontractor; do not select a warehouse' using errcode='22023';
    end if;
    if v_op.sent_quantity + p_quantity > v_job.planned_quantity then
      raise exception 'First-stage dispatch exceeds the subcontract job planned quantity' using errcode='23514';
    end if;
  end if;

  insert into public.production_operation_transactions (
    production_operation_id, transaction_type, quantity, warehouse_id,
    contractor_party_id, transaction_date, notes, created_by
  ) values (
    p_operation_id, 'sent', p_quantity, p_warehouse_id,
    v_op.contractor_party_id, coalesce(p_transaction_date, current_date), p_notes, auth.uid()
  ) returning id into v_tx;

  insert into public.subcontract_operation_custody_transactions (
    organization_id, branch_id, subcontract_job_id, production_operation_id,
    operation_transaction_id, movement_type, product_id,
    source_party_id, source_warehouse_id, destination_party_id,
    quantity, accepted_quantity, rejected_quantity, transaction_date, notes, created_by
  ) values (
    v_job.organization_id, v_job.branch_id, v_job.id, v_op.id,
    v_tx, 'dispatch', v_job.product_id,
    v_source_party_id, v_source_warehouse_id, v_op.contractor_party_id,
    p_quantity, p_quantity, 0, coalesce(p_transaction_date, current_date), p_notes, auth.uid()
  );

  update public.production_operations
  set sent_quantity = sent_quantity + p_quantity,
      dispatch_warehouse_id = p_warehouse_id,
      status = 'in_progress'
  where id = p_operation_id;

  insert into public.audit_log (
    organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data
  ) values (
    v_job.organization_id, v_job.branch_id, auth.uid(),
    'subcontracting.external_operation.sent',
    'production_operations', p_operation_id,
    jsonb_build_object(
      'quantity', p_quantity,
      'source_party_id', v_source_party_id,
      'source_warehouse_id', v_source_warehouse_id,
      'destination_party_id', v_op.contractor_party_id
    )
  );

  return v_tx;
end;
$function$;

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
      'custody_transaction_id', v_tx,
      'destination_warehouse_id', p_warehouse_id
    )
  );

  return v_tx;
end;
$function$;

revoke all on function private.dispatch_subcontract_external_operation_impl(uuid,numeric,uuid,date,text) from public, anon, authenticated;
revoke all on function private.receive_subcontract_external_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) from public, anon, authenticated;
grant execute on function private.dispatch_subcontract_external_operation_impl(uuid,numeric,uuid,date,text) to authenticated;
grant execute on function private.receive_subcontract_external_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) to authenticated;

commit;
