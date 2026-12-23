-- Test-only: the Lacoste job is open (480, in_progress) but an existing
-- embroidery operation was left completed at 472 with a system-generated
-- 5,664 cost. Reset the stage to pending/480 and reverse that unapproved
-- auto-cost so AP returns to its reviewed balance.
begin;

do $repair$
declare
  v_job uuid;
  v_op uuid;
  v_cost uuid;
  v_journal uuid;
  v_org uuid;
  v_branch uuid;
  v_user uuid;
  v_acct1310 uuid;
  v_acct2100 uuid;
  v_reversal uuid;
begin
  select id into v_job from public.subcontract_jobs where job_number='MGR-PO-28';
  select id into v_org from public.organizations order by created_at limit 1;
  select id into v_branch from public.branches where organization_id=v_org order by created_at limit 1;
  select id into v_user from public.profiles where username='mahmoud.mongy' and is_active limit 1;
  if v_job is null then raise exception 'MGR-PO-28 not found'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',v_user,'role','authenticated')::text,true);

  select id into v_op from public.production_operations where subcontract_job_id=v_job and operation_code='EMB';
  if v_op is null then raise exception 'EMB operation not found'; end if;
  select id,journal_id into v_cost,v_journal from public.subcontract_job_costs
   where production_operation_id=v_op and cost_type='outsourced_operation' and amount=5664;
  if v_cost is null then
    raise notice 'Auto embroidery cost already absent';
  else
    select account_id into v_acct1310 from public.journal_lines where journal_id=v_journal and account_code='1310';
    select account_id into v_acct2100 from public.journal_lines where journal_id=v_journal and account_code='2100';
    if v_acct1310 is null or v_acct2100 is null then raise exception 'Auto-cost journal lines missing'; end if;
    if exists(select 1 from public.journals where branch_id=v_branch and journal_number='MGR-ADJ-EMB-COST-REV') then
      raise exception 'MGR-ADJ-EMB-COST-REV already exists';
    end if;
    v_reversal:=private.create_journal_draft_impl(
      v_org,v_branch,'MGR-ADJ-EMB-COST-REV','2026-12-23',
      'عكس تكلفة تطريز آلية غير معتمدة لأمر Lacoste',
      jsonb_build_array(
        jsonb_build_object('account_id',v_acct2100,'debit',5664,'credit',0,'currency_code','EGP','exchange_rate',1,'description','عكس تكلفة تطريز آلية'),
        jsonb_build_object('account_id',v_acct1310,'debit',0,'credit',5664,'currency_code','EGP','exchange_rate',1,'description','عكس تكلفة تطريز آلية')
      )
    );
    perform private.post_journal_impl(v_reversal);
    delete from public.subcontract_job_costs where id=v_cost;
  end if;

  update public.production_operations
     set status='pending',planned_quantity=480,completed_quantity=0,stage_unit_cost=0,stage_discount=0
   where id=v_op;
  raise notice 'Embroidery stage reset to pending 480 and auto cost reversed';
end
$repair$;

do $verify$
declare v_status text; v_qty numeric; v_completed numeric; v_2100 numeric; v_cost integer;
begin
  select status,planned_quantity,completed_quantity into v_status,v_qty,v_completed
    from public.production_operations where subcontract_job_id=(select id from public.subcontract_jobs where job_number='MGR-PO-28') and operation_code='EMB';
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_2100
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   where j.status='posted' and jl.account_code='2100';
  select count(*) into v_cost from public.subcontract_job_costs where production_operation_id=(select id from public.production_operations where subcontract_job_id=(select id from public.subcontract_jobs where job_number='MGR-PO-28') and operation_code='EMB') and amount=5664;
  if v_status<>'pending' or v_qty<>480 or v_completed<>0 then raise exception 'EMB stage verification failed: % % %',v_status,v_qty,v_completed; end if;
  if v_2100<>-70703.72 then raise exception 'AP after auto-cost reversal is %',v_2100; end if;
  if v_cost<>0 then raise exception 'Auto cost row still exists'; end if;
  raise notice 'Verified EMB pending 480, AP=%',v_2100;
end
$verify$;

commit;
