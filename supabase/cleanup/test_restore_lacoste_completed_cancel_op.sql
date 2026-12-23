-- Test-only, latest owner instruction:
--   1) restore MGR-PO-28 as a completed 472-unit manufacturing order so its
--      finished-goods value is included in inventory again;
--   2) cancel the external embroidery operation/transactions for شكري اسعد.
begin;

do $restore$
declare
  v_job public.subcontract_jobs%rowtype;
  v_user uuid;
  v_org uuid;
  v_branch uuid;
  v_movement public.stock_movements%rowtype;
  v_receipt uuid;
  v_journal uuid;
  v_acct1310 uuid;
  v_acct1320 uuid;
  v_acct5100 uuid;
  v_undo_rev uuid;
  v_undo_cogs uuid;
  v_op uuid;
begin
  select * into v_job from public.subcontract_jobs where job_number='MGR-PO-28' for update;
  if not found then raise exception 'MGR-PO-28 not found'; end if;
  select id into v_org from public.organizations where id=v_job.organization_id;
  select id into v_branch from public.branches where id=v_job.branch_id;
  select id into v_user from public.profiles where username='mahmoud.mongy' and is_active limit 1;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',v_user,'role','authenticated')::text,true);

  select * into v_movement from public.stock_movements
   where product_id=v_job.product_id and journal_id=(select id from public.journals where journal_number='MF-FFBE9E6ABAC24B');
  if not found then raise exception 'Original Lacoste receipt movement not found'; end if;
  select id into v_journal from public.journals where journal_number='MF-FFBE9E6ABAC24B' and status='posted';
  select account_id into v_acct1310 from public.journal_lines where journal_id=v_journal and account_code='1310';
  select account_id into v_acct1320 from public.journal_lines where journal_id=v_journal and account_code='1320';
  select account_id into v_acct5100 from public.journal_lines where journal_id=(select id from public.journals where journal_number='SI-JV-MGR-SI-138') and account_code='5100';

  if not exists(select 1 from public.journals where branch_id=v_branch and journal_number='MGR-ADJ-LACOSTE-REV-UNDO') then
    v_undo_rev:=private.create_journal_draft_impl(
      v_org,v_branch,'MGR-ADJ-LACOSTE-REV-UNDO','2026-12-23',
      'إلغاء عكس استلام Lacoste وإعادة أمر التشغيل مكتملًا بقيمة المخزون',
      jsonb_build_array(
        jsonb_build_object('account_id',v_acct1320,'debit',30972.9704,'credit',0,'currency_code','EGP','exchange_rate',1,'description','إعادة استلام MGR-PO-28'),
        jsonb_build_object('account_id',v_acct1310,'debit',0,'credit',30972.9704,'currency_code','EGP','exchange_rate',1,'description','إعادة استلام MGR-PO-28')
      )
    );
    perform private.post_journal_impl(v_undo_rev);
  end if;

  if not exists(select 1 from public.journals where branch_id=v_branch and journal_number='MGR-ADJ-LACOSTE-COGS-UNDO') then
    v_undo_cogs:=private.create_journal_draft_impl(
      v_org,v_branch,'MGR-ADJ-LACOSTE-COGS-UNDO','2026-12-23',
      'إلغاء تصحيح تكلفة مبيعات Lacoste وإعادة التكلفة الأصلية',
      jsonb_build_array(
        jsonb_build_object('account_id',v_acct1320,'debit',122067.0655,'credit',0,'currency_code','EGP','exchange_rate',1,'description','إعادة تكلفة بيع Lacoste'),
        jsonb_build_object('account_id',v_acct5100,'debit',0,'credit',122067.0655,'currency_code','EGP','exchange_rate',1,'description','إعادة تكلفة بيع Lacoste')
      )
    );
    perform private.post_journal_impl(v_undo_cogs);
  end if;

  if not exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=v_job.id) then
    insert into public.subcontract_job_receipts(
      subcontract_job_id,product_id,variant_id,warehouse_id,receipt_date,
      received_quantity,accepted_quantity,rejected_quantity,unit_cost,notes,received_by,journal_id,stock_movement_id
    ) values (
      v_job.id,v_job.product_id,v_job.variant_id,v_movement.warehouse_id,'2026-12-03',
      472,472,0,65.6207,'إعادة استلام أمر Lacoste مكتملًا بعد قرار المالك',v_user,v_journal,v_movement.id
    ) returning id into v_receipt;
  else
    select id into v_receipt from public.subcontract_job_receipts where subcontract_job_id=v_job.id;
  end if;

  update public.stock_movements
     set quantity_in=472,entered_quantity=472,subcontract_job_receipt_id=v_receipt,unit_cost=65.6207
   where id=v_movement.id;
  update public.stock_cost_layers set quantity_remaining=137 where source_movement_id=v_movement.id;
  update public.stock_cost_layers set quantity_remaining=336
   where source_movement_id=(select id from public.stock_movements where product_id=v_job.product_id and movement_type='purchase_invoice' and quantity_in=336 and unit_cost=430);
  update public.stock_movements set unit_cost=65.6207
   where product_id=v_job.product_id and movement_type='sales_invoice' and quantity_out=335;
  update public.subcontract_jobs set status='completed',planned_quantity=472,received_quantity=472 where id=v_job.id;

  -- Cancel the external embroidery operation and its custody/dispatch records.
  select id into v_op from public.production_operations where subcontract_job_id=v_job.id and operation_code='EMB';
  if v_op is not null then
    delete from public.subcontract_operation_custody_transactions where production_operation_id=v_op;
    delete from public.production_operation_transactions where production_operation_id=v_op;
    delete from public.subcontract_job_costs where production_operation_id=v_op;
    delete from public.production_operations where id=v_op;
  end if;
  delete from public.parties p
   where p.organization_id=v_org and p.party_code='MGR-SUB-EMB'
     and not exists(select 1 from public.production_operations op where op.contractor_party_id=p.id)
     and not exists(select 1 from public.production_operation_transactions t where t.contractor_party_id=p.id);
  raise notice 'Lacoste restored completed 472; external embroidery operation cancelled';
end
$restore$;

do $verify$
declare v_job public.subcontract_jobs%rowtype; v_receipt numeric; v_layer numeric; v_purchase_layer numeric; v_ops integer; v_5100 numeric;
begin
  select * into v_job from public.subcontract_jobs where job_number='MGR-PO-28';
  if v_job.status<>'completed' or v_job.planned_quantity<>472 or v_job.received_quantity<>472 then
    raise exception 'Job verification failed: % % %',v_job.status,v_job.planned_quantity,v_job.received_quantity;
  end if;
  select coalesce(sum(received_quantity),0) into v_receipt from public.subcontract_job_receipts where subcontract_job_id=v_job.id;
  if v_receipt<>472 then raise exception 'Receipt verification failed: %',v_receipt; end if;
  select quantity_remaining into v_layer from public.stock_cost_layers where source_movement_id=(
    select id from public.stock_movements where product_id=v_job.product_id and journal_id=(select id from public.journals where journal_number='MF-FFBE9E6ABAC24B'));
  if v_layer<>137 then raise exception 'Receipt layer % <> 137',v_layer; end if;
  select quantity_remaining into v_purchase_layer from public.stock_cost_layers where source_movement_id=(
    select id from public.stock_movements where product_id=v_job.product_id and movement_type='purchase_invoice' and quantity_in=336 and unit_cost=430);
  if v_purchase_layer<>336 then raise exception 'Purchase layer % <> 336',v_purchase_layer; end if;
  select count(*) into v_ops from public.production_operations where subcontract_job_id=v_job.id;
  if v_ops<>0 then raise exception 'External operations still exist: %',v_ops; end if;
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_5100 from public.journal_lines jl join public.journals j on j.id=jl.journal_id where j.status='posted' and jl.account_code='5100';
  if v_5100<>2382480.24 then raise exception 'COGS after restore is %',v_5100; end if;
  raise notice 'Verified completed 472, receipt 472, layers 137/336, no operations, COGS=%',v_5100;
end
$verify$;

commit;
