-- Test-only, owner request: cancel the external embroidery operation for
-- شكري اسعد / MGR-PO-28. The job stays open (480 in progress) with no external
-- stage and no operation cost.
begin;

do $repair$
declare
  v_job public.subcontract_jobs%rowtype;
  v_op uuid;
  v_tx integer;
  v_costs integer;
  v_user uuid;
begin
  select id into v_user from public.profiles where username='mahmoud.mongy' and is_active limit 1;
  select * into v_job from public.subcontract_jobs where job_number='MGR-PO-28' for update;
  if not found then raise exception 'MGR-PO-28 not found'; end if;
  select id into v_op from public.production_operations where subcontract_job_id=v_job.id and operation_code='EMB';
  if v_op is null then
    raise notice 'No EMB operation to cancel';
  else
    select count(*) into v_tx from public.production_operation_transactions where production_operation_id=v_op;
    select count(*) into v_costs from public.subcontract_job_costs where production_operation_id=v_op;
    delete from public.subcontract_operation_custody_transactions where production_operation_id=v_op;
    delete from public.production_operation_transactions where production_operation_id=v_op;
    delete from public.subcontract_job_costs where production_operation_id=v_op;
    delete from public.production_operations where id=v_op;
    insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
    values(v_job.organization_id,v_job.branch_id,v_user,'subcontracting.external_operation.cancelled','production_operations',v_op,
      jsonb_build_object('job_id',v_job.id,'operation_code','EMB','transactions',v_tx,'cost_rows',v_costs),
      jsonb_build_object('job_id',v_job.id,'operation_code','EMB','cancelled',true));
    raise notice 'Cancelled EMB operation (% transactions, % cost rows)',v_tx,v_costs;
  end if;
  delete from public.parties p
   where p.organization_id=v_job.organization_id and p.party_code='MGR-SUB-EMB'
     and not exists(select 1 from public.production_operations op where op.contractor_party_id=p.id)
     and not exists(select 1 from public.production_operation_transactions t where t.contractor_party_id=p.id);
end
$repair$;

do $verify$
declare v_ops integer; v_job public.subcontract_jobs%rowtype;
begin
  select count(*) into v_ops from public.production_operations
   where subcontract_job_id=(select id from public.subcontract_jobs where job_number='MGR-PO-28');
  if v_ops<>0 then raise exception 'External operations still exist: %',v_ops; end if;
  select * into v_job from public.subcontract_jobs where job_number='MGR-PO-28';
  if v_job.status<>'in_progress' or v_job.planned_quantity<>480 or v_job.received_quantity<>0 then
    raise exception 'Lacoste job state changed unexpectedly: % % %',v_job.status,v_job.planned_quantity,v_job.received_quantity;
  end if;
  raise notice 'Verified MGR-PO-28 in_progress 480 with no external operations';
end
$verify$;

commit;
