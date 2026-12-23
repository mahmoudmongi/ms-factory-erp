-- Test-only, owner decision B: the 336 units on purchase invoice 111 from
-- Hook are the real purchase; the 472 subcontract receipt on MGR-PO-28 is
-- bogus. Reverse that receipt, re-cost the 335 sold units at 430, reopen the
-- Lacoste job as 480 in progress, and add its external embroidery stage.
-- Also add the missing 1120 "E-Wallets" parent account in the chart.
begin;

do $repair$
declare
  v_org uuid;
  v_branch uuid;
  v_user uuid;
  v_parent uuid;
  v_job public.subcontract_jobs%rowtype;
  v_receipt public.subcontract_job_receipts%rowtype;
  v_receipt_movement public.stock_movements%rowtype;
  v_purchase_movement public.stock_movements%rowtype;
  v_sale_movement public.stock_movements%rowtype;
  v_acct1310 uuid;
  v_acct1320 uuid;
  v_acct5100 uuid;
  v_amount numeric;
  v_cogs numeric;
  v_delta numeric;
  v_reversal uuid;
  v_cogs_journal uuid;
  v_contractor uuid;
  v_operation uuid;
begin
  select id into v_org from public.organizations order by created_at limit 1;
  select id into v_branch from public.branches where organization_id=v_org order by created_at limit 1;
  select id into v_user from public.profiles where username='mahmoud.mongy' and is_active limit 1;
  if v_org is null or v_branch is null or v_user is null then raise exception 'Missing Test organization, branch, or user'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',v_user,'role','authenticated')::text,true);

  -- Wallet parent account.
  insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance,allow_posting,is_active,cash_flow_category)
  select v_org,'1120','المحافظ الإلكترونية','E-Wallets','asset','debit',false,true,'unclassified'
  where not exists(select 1 from public.chart_of_accounts where organization_id=v_org and account_code='1120');
  select id into v_parent from public.chart_of_accounts where organization_id=v_org and account_code='1120';
  update public.chart_of_accounts set parent_account_id=v_parent
   where organization_id=v_org and account_code in ('112001','112002','112003');

  select * into v_job from public.subcontract_jobs where job_number='MGR-PO-28' for update;
  if not found then raise exception 'MGR-PO-28 not found'; end if;

  if v_job.status='in_progress' and v_job.planned_quantity=480 and coalesce(v_job.received_quantity,0)=0
     and not exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=v_job.id) then
    raise notice 'Lacoste job already corrected';
  else
    if v_job.status<>'completed' or v_job.planned_quantity<>472 or coalesce(v_job.received_quantity,0)<>472 then
      raise exception 'MGR-PO-28 guard: unexpected job status %, planned %, received %',v_job.status,v_job.planned_quantity,v_job.received_quantity;
    end if;
    select * into v_receipt from public.subcontract_job_receipts where subcontract_job_id=v_job.id;
    if not found or v_receipt.received_quantity<>472 or v_receipt.accepted_quantity<>472 or v_receipt.rejected_quantity<>0 then
      raise exception 'MGR-PO-28 guard: unexpected receipt';
    end if;
    select coalesce(sum(debit),0) into v_amount from public.journal_lines where journal_id=v_receipt.journal_id and account_code='1320';
    if v_amount<>30972.9704 then raise exception 'MGR-PO-28 guard: receipt amount %',v_amount; end if;
    select account_id into v_acct1310 from public.journal_lines where journal_id=v_receipt.journal_id and account_code='1310';
    select account_id into v_acct1320 from public.journal_lines where journal_id=v_receipt.journal_id and account_code='1320';

    select * into v_receipt_movement from public.stock_movements where id=v_receipt.stock_movement_id;
    if not found or v_receipt_movement.quantity_in<>472 then raise exception 'MGR-PO-28 guard: receipt movement'; end if;
    if (select quantity_remaining from public.stock_cost_layers where source_movement_id=v_receipt_movement.id)<>137 then
      raise exception 'MGR-PO-28 guard: receipt layer is not 137 remaining';
    end if;
    select * into v_purchase_movement from public.stock_movements
     where product_id=v_job.product_id and movement_type='purchase_invoice' and quantity_in=336 and unit_cost=430;
    if not found then raise exception 'MGR-PO-28 guard: Hook purchase movement 336@430 not found'; end if;
    if (select quantity_remaining from public.stock_cost_layers where source_movement_id=v_purchase_movement.id)<>336 then
      raise exception 'MGR-PO-28 guard: purchase layer is not 336 remaining';
    end if;
    select * into v_sale_movement from public.stock_movements
     where product_id=v_job.product_id and movement_type='sales_invoice' and quantity_out=335;
    if not found then raise exception 'MGR-PO-28 guard: Lacoste sale movement not found'; end if;
    select coalesce(sum(debit),0) into v_cogs from public.journal_lines where journal_id=v_sale_movement.journal_id and account_code='5100';
    if v_cogs<=0 then raise exception 'MGR-PO-28 guard: sale COGS not found'; end if;
    select account_id into v_acct5100 from public.journal_lines where journal_id=v_sale_movement.journal_id and account_code='5100';
    v_delta:=round(335*430-v_cogs,4);
    if v_delta<=0 then raise exception 'MGR-PO-28 guard: non-positive COGS delta %',v_delta; end if;

    v_reversal:=private.create_journal_draft_impl(
      v_org,v_branch,'MGR-ADJ-LACOSTE-REV','2026-12-23',
      'عكس استلام تصنيع Lacoste غير الصحيح: الكمية 472 مشتريات Hook وليست إنتاجًا',
      jsonb_build_array(
        jsonb_build_object('account_id',v_acct1310,'debit',v_amount,'credit',0,'currency_code','EGP','exchange_rate',1,'description','عكس استلام MGR-PO-28'),
        jsonb_build_object('account_id',v_acct1320,'debit',0,'credit',v_amount,'currency_code','EGP','exchange_rate',1,'description','عكس استلام MGR-PO-28')
      )
    );
    perform private.post_journal_impl(v_reversal);

    v_cogs_journal:=private.create_journal_draft_impl(
      v_org,v_branch,'MGR-ADJ-LACOSTE-COGS','2026-12-23',
      'تصحيح تكلفة مبيعات Lacoste 335 قطعة إلى سعر شراء Hook 430',
      jsonb_build_array(
        jsonb_build_object('account_id',v_acct5100,'debit',v_delta,'credit',0,'currency_code','EGP','exchange_rate',1,'description','تصحيح تكلفة بيع Lacoste'),
        jsonb_build_object('account_id',v_acct1320,'debit',0,'credit',v_delta,'currency_code','EGP','exchange_rate',1,'description','تصحيح تكلفة بيع Lacoste')
      )
    );
    perform private.post_journal_impl(v_cogs_journal);

    update public.stock_movements set quantity_in=0, entered_quantity=0, subcontract_job_receipt_id=null where id=v_receipt_movement.id;
    update public.stock_cost_layers set quantity_remaining=0 where source_movement_id=v_receipt_movement.id;
    update public.stock_cost_layers set quantity_remaining=quantity_remaining-335 where source_movement_id=v_purchase_movement.id;
    update public.stock_movements set unit_cost=430 where id=v_sale_movement.id;
    delete from public.subcontract_job_receipts where id=v_receipt.id;
    update public.subcontract_jobs set status='in_progress',planned_quantity=480,received_quantity=0 where id=v_job.id;
    insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
    values(v_org,v_branch,v_user,'subcontract_job.receipt_reversed_lacoste','subcontract_jobs',v_job.id,
      jsonb_build_object('status','completed','planned_quantity',472,'received_quantity',472,'receipt_journal_id',v_receipt.journal_id),
      jsonb_build_object('status','in_progress','planned_quantity',480,'received_quantity',0,'reversal_journal_id',v_reversal,'cogs_journal_id',v_cogs_journal,'decision','B: 336 units on purchase invoice 111 are the real purchase'));
  end if;

  -- External embroidery stage. The stage contractor is a new subcontractor;
  -- the existing supplier شكري اسعد keeps its supplier ledger untouched.
  insert into public.parties(organization_id,party_code,name_ar,name_en,party_kind,is_active)
  select v_org,'MGR-SUB-EMB','ورشة التطريز','Embroidery Workshop','subcontractor',true
  where not exists(select 1 from public.parties where organization_id=v_org and party_code='MGR-SUB-EMB');
  select id into v_contractor from public.parties where organization_id=v_org and party_code='MGR-SUB-EMB';
  if not exists(select 1 from public.production_operations where subcontract_job_id=v_job.id and sequence_no=1) then
    v_operation:=public.create_external_subcontract_operation(v_job.id,'EMB','التطريز','Embroidery',1,480,v_contractor,'مرحلة تطريز خارجية لأمر Lacoste',0,0,'EGP',1);
  end if;
  raise notice 'Lacoste job corrected and embroidery stage added';
end
$repair$;

do $verify$
declare
  v_job public.subcontract_jobs%rowtype;
  v_parent uuid;
  v_children integer;
  v_ops integer;
  v_layer numeric;
begin
  select * into v_job from public.subcontract_jobs where job_number='MGR-PO-28';
  if v_job.status<>'in_progress' or v_job.planned_quantity<>480 or v_job.received_quantity<>0 then
    raise exception 'Lacoste job verification failed: %, %, %',v_job.status,v_job.planned_quantity,v_job.received_quantity;
  end if;
  if exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=v_job.id) then raise exception 'Receipt still exists'; end if;
  select id into v_parent from public.chart_of_accounts where organization_id=v_job.organization_id and account_code='1120';
  select count(*) into v_children from public.chart_of_accounts where organization_id=v_job.organization_id and parent_account_id=v_parent and account_code in ('112001','112002','112003');
  if v_children<>3 then raise exception 'Wallet parent has % children',v_children; end if;
  select count(*) into v_ops from public.production_operations where subcontract_job_id=v_job.id and operation_code='EMB' and operation_type='external';
  if v_ops<>1 then raise exception 'Embroidery stage not created'; end if;
  select coalesce(quantity_remaining,0) into v_layer from public.stock_cost_layers where source_movement_id=(
    select id from public.stock_movements where product_id=v_job.product_id and movement_type='purchase_invoice' and quantity_in=336 and unit_cost=430);
  if v_layer<>1 then raise exception 'Hook purchase layer remaining is %, expected 1',v_layer; end if;
  raise notice 'Verified Lacoste in_progress 480, embroidery stage, wallet parent 1120, Hook layer 1';
end
$verify$;

commit;
