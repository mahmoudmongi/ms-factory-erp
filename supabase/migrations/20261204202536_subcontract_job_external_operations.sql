-- Allow outsourced operations to belong either to an in-house production order
-- or to a subcontract manufacturing job. This keeps embroidery/printing/washing
-- inside the original manufacturing order instead of creating a second finished-goods job.
begin;

alter table public.production_operations
  alter column production_order_id drop not null,
  add column if not exists subcontract_job_id uuid references public.subcontract_jobs(id) on delete cascade;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.production_operations'::regclass
      and conname='production_operations_single_parent_check'
  ) then
    alter table public.production_operations
      add constraint production_operations_single_parent_check
      check ((production_order_id is not null)::int + (subcontract_job_id is not null)::int = 1);
  end if;
end $$;

drop policy if exists production_operations_select on public.production_operations;
create policy production_operations_select on public.production_operations
for select to authenticated using (
 exists(select 1 from public.production_orders po
   where po.id=production_operations.production_order_id
     and private.has_any_permission(array['production.view','production.manage'],po.branch_id))
 or exists(select 1 from public.subcontract_jobs sj
   where sj.id=production_operations.subcontract_job_id
     and private.has_any_permission(array['subcontracting.view','subcontracting.manage'],sj.branch_id))
);
drop policy if exists production_operations_insert on public.production_operations;
create policy production_operations_insert on public.production_operations
for insert to authenticated with check (
 (exists(select 1 from public.production_orders po where po.id=production_operations.production_order_id
   and po.status='draft' and private.has_permission('production.manage',po.branch_id)))
 or
 (exists(select 1 from public.subcontract_jobs sj where sj.id=production_operations.subcontract_job_id
   and sj.status='draft' and private.has_permission('subcontracting.manage',sj.branch_id)))
);
drop policy if exists production_operations_update on public.production_operations;
create policy production_operations_update on public.production_operations
for update to authenticated using (
 (exists(select 1 from public.production_orders po where po.id=production_operations.production_order_id
   and po.status='draft' and private.has_permission('production.manage',po.branch_id)))
 or
 (exists(select 1 from public.subcontract_jobs sj where sj.id=production_operations.subcontract_job_id
   and sj.status='draft' and private.has_permission('subcontracting.manage',sj.branch_id)))
) with check (
 (exists(select 1 from public.production_orders po where po.id=production_operations.production_order_id
   and po.status='draft' and private.has_permission('production.manage',po.branch_id)))
 or
 (exists(select 1 from public.subcontract_jobs sj where sj.id=production_operations.subcontract_job_id
   and sj.status='draft' and private.has_permission('subcontracting.manage',sj.branch_id)))
);

create unique index if not exists production_operations_subcontract_job_sequence_uidx
  on public.production_operations(subcontract_job_id, sequence_no)
  where subcontract_job_id is not null;

create index if not exists production_operations_subcontract_job_idx
  on public.production_operations(subcontract_job_id, sequence_no)
  where subcontract_job_id is not null;

drop policy if exists production_operation_transactions_select on public.production_operation_transactions;
create policy production_operation_transactions_select
on public.production_operation_transactions
for select to authenticated
using (
  exists (
    select 1
    from public.production_operations op
    left join public.production_orders po on po.id=op.production_order_id
    left join public.subcontract_jobs sj on sj.id=op.subcontract_job_id
    where op.id=production_operation_transactions.production_operation_id
      and (
        (po.id is not null and private.has_any_permission(array['production.view','production.manage'],po.branch_id))
        or
        (sj.id is not null and private.has_any_permission(array['subcontracting.view','subcontracting.manage'],sj.branch_id))
      )
  )
);

create or replace function private.create_external_subcontract_operation_impl(
  p_job_id uuid,p_operation_code text,p_name_ar text,p_name_en text,
  p_sequence_no integer,p_planned_quantity numeric,p_contractor_party_id uuid,
  p_service_notes text default null
) returns uuid
language plpgsql security definer set search_path=''
as $function$
declare v_job public.subcontract_jobs%rowtype; v_party public.parties%rowtype; v_id uuid;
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
     and is_active and party_kind in ('subcontractor','supplier','both');
  if not found then raise exception 'Choose an active service provider in this organization' using errcode='22023'; end if;
  if nullif(trim(p_operation_code),'') is null or nullif(trim(p_name_ar),'') is null
     or p_sequence_no<=0 or p_planned_quantity<=0 or p_planned_quantity>v_job.planned_quantity then
    raise exception 'External operation details or quantity are invalid' using errcode='22023';
  end if;
  if exists(select 1 from public.production_operations where subcontract_job_id=p_job_id and sequence_no=p_sequence_no) then
    raise exception 'Operation sequence number already exists' using errcode='23505';
  end if;
  insert into public.production_operations(
    subcontract_job_id,operation_code,name_ar,name_en,sequence_no,planned_quantity,
    completed_quantity,status,operation_type,contractor_party_id,service_notes
  ) values(
    p_job_id,trim(p_operation_code),trim(p_name_ar),nullif(trim(p_name_en),''),p_sequence_no,
    p_planned_quantity,0,'pending','external',p_contractor_party_id,nullif(trim(p_service_notes),'')
  ) returning id into v_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontracting.external_operation.created',
    'production_operations',v_id,jsonb_build_object('job_id',p_job_id,'operation_code',p_operation_code,
      'contractor_id',p_contractor_party_id,'planned_quantity',p_planned_quantity));
  return v_id;
end;
$function$;

create or replace function private.dispatch_subcontract_external_operation_impl(
  p_operation_id uuid,p_quantity numeric,p_warehouse_id uuid,p_transaction_date date,p_notes text default null
) returns uuid
language plpgsql security definer set search_path=''
as $function$
declare v_op public.production_operations%rowtype; v_job public.subcontract_jobs%rowtype; v_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_op from public.production_operations where id=p_operation_id for update;
  if not found or v_op.operation_type<>'external' or v_op.subcontract_job_id is null then
    raise exception 'Subcontract external operation not found' using errcode='P0002';
  end if;
  select * into v_job from public.subcontract_jobs where id=v_op.subcontract_job_id for update;
  if not private.has_permission('subcontracting.manage',v_job.branch_id) then
    raise exception 'Subcontracting management permission required' using errcode='42501';
  end if;
  if exists(
    select 1 from public.production_operations prior
    where prior.subcontract_job_id=v_job.id and prior.sequence_no<v_op.sequence_no
      and prior.status<>'completed'
  ) then raise exception 'Complete the previous external operation stage before dispatching this stage' using errcode='22023'; end if;
  if exists(
    select 1 from public.production_operations prior
    where prior.subcontract_job_id=v_job.id and prior.sequence_no=(
      select max(p2.sequence_no) from public.production_operations p2
      where p2.subcontract_job_id=v_job.id and p2.sequence_no<v_op.sequence_no
    )
      and v_op.sent_quantity+p_quantity>prior.completed_quantity
  ) then
    raise exception 'Dispatch quantity exceeds accepted output from the previous stage' using errcode='23514';
  end if;
  if v_job.status not in ('in_progress','ready_to_receive') then
    raise exception 'Subcontract job is not open for external processing' using errcode='22023';
  end if;
  if p_quantity<=0 or v_op.sent_quantity+p_quantity>v_op.planned_quantity then
    raise exception 'Sent quantity exceeds remaining planned quantity' using errcode='23514';
  end if;
  if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_job.branch_id and is_active) then
    raise exception 'Choose a valid dispatch warehouse' using errcode='22023';
  end if;
  insert into public.production_operation_transactions(
    production_operation_id,transaction_type,quantity,warehouse_id,contractor_party_id,
    transaction_date,notes,created_by
  ) values(p_operation_id,'sent',p_quantity,p_warehouse_id,v_op.contractor_party_id,
    coalesce(p_transaction_date,current_date),p_notes,auth.uid()) returning id into v_id;
  update public.production_operations set sent_quantity=sent_quantity+p_quantity,
    dispatch_warehouse_id=p_warehouse_id,status='in_progress' where id=p_operation_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontracting.external_operation.sent',
    'production_operations',p_operation_id,jsonb_build_object('quantity',p_quantity,'warehouse_id',p_warehouse_id));
  return v_id;
end;
$function$;

create or replace function private.receive_subcontract_external_operation_impl(
  p_operation_id uuid,p_received_quantity numeric,p_rejected_quantity numeric,p_warehouse_id uuid,
  p_cost_amount numeric,p_currency_code text,p_exchange_rate numeric,p_transaction_date date,p_notes text default null
) returns uuid
language plpgsql security definer set search_path=''
as $function$
declare
  v_op public.production_operations%rowtype; v_job public.subcontract_jobs%rowtype;
  v_sent numeric; v_returned numeric; v_tx uuid; v_cost_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_op from public.production_operations where id=p_operation_id for update;
  if not found or v_op.operation_type<>'external' or v_op.subcontract_job_id is null then
    raise exception 'Subcontract external operation not found' using errcode='P0002';
  end if;
  select * into v_job from public.subcontract_jobs where id=v_op.subcontract_job_id for update;
  if not private.has_permission('subcontracting.manage',v_job.branch_id) then
    raise exception 'Subcontracting management permission required' using errcode='42501';
  end if;
  select coalesce(sum(quantity),0) into v_sent
    from public.production_operation_transactions
    where production_operation_id=p_operation_id and transaction_type='sent';
  select coalesce(sum(quantity),0) into v_returned
    from public.production_operation_transactions
    where production_operation_id=p_operation_id and transaction_type='received';
  if p_received_quantity<0 or p_rejected_quantity<0
     or p_received_quantity+p_rejected_quantity<=0
     or p_received_quantity+p_rejected_quantity>v_sent-v_returned then
    raise exception 'Returned quantity exceeds outstanding dispatched quantity' using errcode='23514';
  end if;
  if p_cost_amount<0 or p_exchange_rate<=0 or length(trim(coalesce(p_currency_code,'')))<>3 then
    raise exception 'Service cost or currency is invalid' using errcode='22023';
  end if;
  if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_job.branch_id and is_active) then
    raise exception 'Choose a valid receiving warehouse' using errcode='22023';
  end if;
  insert into public.production_operation_transactions(
    production_operation_id,transaction_type,quantity,rejected_quantity,warehouse_id,
    contractor_party_id,cost_amount,currency_code,exchange_rate,transaction_date,notes,created_by
  ) values(p_operation_id,'received',p_received_quantity+p_rejected_quantity,p_rejected_quantity,
    p_warehouse_id,v_op.contractor_party_id,p_cost_amount,upper(p_currency_code),p_exchange_rate,
    coalesce(p_transaction_date,current_date),p_notes,auth.uid()) returning id into v_tx;
  if p_cost_amount>0 then
    insert into public.subcontract_job_costs(
      subcontract_job_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by
    ) values(v_job.id,'outsourced_operation',v_op.name_ar||' - '||coalesce(p_notes,'خدمة تشغيل خارجية'),
      p_cost_amount,upper(p_currency_code),p_exchange_rate,coalesce(p_transaction_date,current_date),auth.uid())
    returning id into v_cost_id;
  end if;
  select coalesce(sum(quantity-rejected_quantity),0),coalesce(sum(rejected_quantity),0)
    into v_returned, v_sent
    from public.production_operation_transactions
    where production_operation_id=p_operation_id and transaction_type='received';
  update public.production_operations set completed_quantity=v_returned,rejected_quantity=v_sent,
    status=case when sent_quantity>=planned_quantity and sent_quantity<=v_returned+v_sent then 'completed' else 'in_progress' end
    where id=p_operation_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontracting.external_operation.received',
    'production_operations',p_operation_id,jsonb_build_object('accepted_quantity',p_received_quantity,
      'rejected_quantity',p_rejected_quantity,'cost_amount',p_cost_amount,'currency',upper(p_currency_code),
      'job_cost_id',v_cost_id));
  return v_tx;
end;
$function$;

create or replace function public.create_external_subcontract_operation(
  p_job_id uuid,p_operation_code text,p_name_ar text,p_name_en text,p_sequence_no integer,
  p_planned_quantity numeric,p_contractor_party_id uuid,p_service_notes text default null
) returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.create_external_subcontract_operation_impl($1,$2,$3,$4,$5,$6,$7,$8); $function$;

create or replace function public.dispatch_subcontract_external_operation(
  p_operation_id uuid,p_quantity numeric,p_warehouse_id uuid,p_transaction_date date default current_date,p_notes text default null
) returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.dispatch_subcontract_external_operation_impl($1,$2,$3,$4,$5); $function$;

create or replace function public.receive_subcontract_external_operation(
  p_operation_id uuid,p_received_quantity numeric,p_rejected_quantity numeric,p_warehouse_id uuid,
  p_cost_amount numeric,p_currency_code text default 'EGP',p_exchange_rate numeric default 1,
  p_transaction_date date default current_date,p_notes text default null
) returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.receive_subcontract_external_operation_impl($1,$2,$3,$4,$5,$6,$7,$8,$9); $function$;

revoke all on function private.create_external_subcontract_operation_impl(uuid,text,text,text,integer,numeric,uuid,text) from public,anon;
revoke all on function private.dispatch_subcontract_external_operation_impl(uuid,numeric,uuid,date,text) from public,anon;
revoke all on function private.receive_subcontract_external_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) from public,anon;
grant execute on function private.create_external_subcontract_operation_impl(uuid,text,text,text,integer,numeric,uuid,text) to authenticated;
grant execute on function private.dispatch_subcontract_external_operation_impl(uuid,numeric,uuid,date,text) to authenticated;
grant execute on function private.receive_subcontract_external_operation_impl(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) to authenticated;

revoke all on function public.create_external_subcontract_operation(uuid,text,text,text,integer,numeric,uuid,text) from public,anon;
revoke all on function public.dispatch_subcontract_external_operation(uuid,numeric,uuid,date,text) from public,anon;
revoke all on function public.receive_subcontract_external_operation(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) from public,anon;
grant execute on function public.create_external_subcontract_operation(uuid,text,text,text,integer,numeric,uuid,text) to authenticated;
grant execute on function public.dispatch_subcontract_external_operation(uuid,numeric,uuid,date,text) to authenticated;
grant execute on function public.receive_subcontract_external_operation(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text) to authenticated;

-- A subcontract job cannot be closed while any external operation stage is outstanding.
create or replace function private.receive_subcontract_output_impl(
  p_job_id uuid,p_warehouse_id uuid,p_received_quantity numeric,p_accepted_quantity numeric,
  p_rejected_quantity numeric,p_receipt_date date,p_notes text
) returns uuid
language plpgsql security definer set search_path='public','private','pg_temp'
as $function$
declare
  v_job public.subcontract_jobs%rowtype; v_total_cost numeric; v_unit_cost numeric;
  v_receipt_id uuid; v_movement_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_job from public.subcontract_jobs where id=p_job_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
  if not private.has_permission('subcontracting.manage',v_job.branch_id)
     or not private.has_permission('inventory.move',v_job.branch_id) then
    raise exception 'You do not have permission to receive subcontract output' using errcode='42501';
  end if;
  if v_job.status<>'ready_to_receive' then
    raise exception 'All dispatched materials must be reconciled before receipt' using errcode='22023';
  end if;
  if exists(select 1 from public.production_operations
    where subcontract_job_id=p_job_id and operation_type='external' and status<>'completed') then
    raise exception 'Complete all external operation stages before receiving final subcontract output' using errcode='22023';
  end if;
  if exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=p_job_id) then
    raise exception 'Subcontract output has already been received' using errcode='22023';
  end if;
  if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_job.branch_id and is_active) then
    raise exception 'Finished goods warehouse is invalid' using errcode='22023';
  end if;
  if p_received_quantity<>v_job.planned_quantity or p_received_quantity<=0 or p_accepted_quantity<=0
     or p_rejected_quantity<0 or p_accepted_quantity+p_rejected_quantity<>p_received_quantity then
    raise exception 'Final receipt must reconcile the full planned quantity into accepted and rejected quantities' using errcode='23514';
  end if;
  select coalesce(sum((consumed_quantity+waste_quantity)*unit_cost),0)
    into v_total_cost from public.subcontract_job_materials where subcontract_job_id=p_job_id;
  select v_total_cost+coalesce(sum(amount*exchange_rate),0)
    into v_total_cost from public.subcontract_job_costs where subcontract_job_id=p_job_id;
  v_unit_cost:=round(v_total_cost/p_accepted_quantity,6);
  insert into public.subcontract_job_receipts(
    subcontract_job_id,product_id,warehouse_id,receipt_date,received_quantity,
    accepted_quantity,rejected_quantity,unit_cost,notes,received_by
  ) values(p_job_id,v_job.product_id,p_warehouse_id,coalesce(p_receipt_date,current_date),
    p_received_quantity,p_accepted_quantity,p_rejected_quantity,v_unit_cost,p_notes,auth.uid())
  returning id into v_receipt_id;
  insert into public.stock_movements(
    organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,subcontract_job_id
  )
  select v_job.organization_id,v_job.branch_id,p_warehouse_id,v_job.product_id,
    coalesce(p_receipt_date,current_date)::timestamptz,'subcontract_receipt',
    p_accepted_quantity,0,v_unit_cost,auth.uid(),p_accepted_quantity,p.base_unit,1,p_job_id
  from public.products p where p.id=v_job.product_id returning id into v_movement_id;
  update public.subcontract_job_receipts set stock_movement_id=v_movement_id where id=v_receipt_id;
  update public.subcontract_jobs set received_quantity=p_accepted_quantity,status='completed' where id=p_job_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract_job.completed','subcontract_jobs',p_job_id,
    jsonb_build_object('status','ready_to_receive'),
    jsonb_build_object('status','completed','accepted_quantity',p_accepted_quantity,'unit_cost',v_unit_cost));
  return v_receipt_id;
end;
$function$;

revoke all on function private.receive_subcontract_output_impl(uuid,uuid,numeric,numeric,numeric,date,text) from public,anon;
grant execute on function private.receive_subcontract_output_impl(uuid,uuid,numeric,numeric,numeric,date,text) to authenticated;

commit;
