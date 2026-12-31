-- Per-source bank fees on cash vouchers.
--
-- A voucher can collect through several bank accounts or e-wallets, and each of
-- them charges its own transfer fee. Until now the fee lived on the document and
-- was netted off the FIRST non-cash source only, so a second bank row had no fee
-- of its own. The fee now lives on the source row (cash_document_tenders), the
-- document keeps the sum as a mirror for the register, and posting nets every
-- row by its own fee and posts one 6130 line per row.
--
-- Which rows may carry a fee is decided by the row's payment method (bank,
-- check or wallet) — never by an account id or an account name — so any new
-- bank account or e-wallet works with no further change.
--
-- Legacy rows: a document whose sources carry no fee keeps the old behaviour
-- (the document-level fee is applied to the first non-cash source), so drafts
-- created before this migration post exactly as before.

alter table public.cash_document_tenders
  add column if not exists bank_fees numeric(20,4) not null default 0;

alter table public.cash_document_tenders drop constraint if exists cash_document_tenders_bank_fees_non_negative;
alter table public.cash_document_tenders add constraint cash_document_tenders_bank_fees_non_negative
  check (bank_fees >= 0);

alter table public.cash_document_tenders drop constraint if exists cash_document_tenders_bank_fees_cash_only;
alter table public.cash_document_tenders add constraint cash_document_tenders_bank_fees_cash_only
  check (bank_fees = 0 or payment_method <> 'cash');

alter table public.cash_document_tenders drop constraint if exists cash_document_tenders_bank_fees_within_amount;
alter table public.cash_document_tenders add constraint cash_document_tenders_bank_fees_within_amount
  check (bank_fees <= amount);

-- Existing vouchers: move the document fee onto the source that used to pay it.
update public.cash_document_tenders t
   set bank_fees = cd.bank_fees
  from public.cash_documents cd
 where t.cash_document_id = cd.id
   and coalesce(cd.bank_fees, 0) > 0
   and t.payment_method <> 'cash'
   and t.id = (select t2.id from public.cash_document_tenders t2
                where t2.cash_document_id = cd.id and t2.payment_method <> 'cash'
                order by t2.created_at, t2.id limit 1);

-- Draft/approved vouchers: set or clear the fee of ONE source row and refresh
-- the document mirror. Posted vouchers go through edit_posted_cash_document.
create or replace function private.set_cash_document_tender_bank_fees_impl(p_tender_id uuid, p_bank_fees numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_tender public.cash_document_tenders%rowtype;
  v_doc public.cash_documents%rowtype;
  v_fees numeric := coalesce(p_bank_fees, 0);
  v_sum numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_tender from public.cash_document_tenders where id = p_tender_id for update;
  if not found then raise exception 'Voucher source not found' using errcode = 'P0002'; end if;
  select * into v_doc from public.cash_documents where id = v_tender.cash_document_id for update;
  if not private.has_permission('treasury.manage', v_doc.branch_id) then
    raise exception 'Treasury management permission required' using errcode = '42501';
  end if;
  if v_doc.status not in ('draft', 'approved') then
    raise exception 'Bank fees of a posted voucher are changed through the posted voucher editor' using errcode = '22023';
  end if;
  if v_fees < 0 then raise exception 'Bank fees cannot be negative' using errcode = '23514'; end if;
  if v_fees > 0 and v_tender.payment_method = 'cash' then
    raise exception 'Bank fees apply to bank or wallet sources only' using errcode = '22023';
  end if;
  if v_fees > v_tender.amount then
    raise exception 'Bank fees cannot exceed the bank source amount' using errcode = '23514';
  end if;

  update public.cash_document_tenders set bank_fees = v_fees where id = v_tender.id;
  select coalesce(sum(t.bank_fees), 0) into v_sum
    from public.cash_document_tenders t where t.cash_document_id = v_doc.id;
  update public.cash_documents
     set bank_fees = v_sum,
         bank_fees_account_id = case when v_sum > 0 then coalesce(bank_fees_account_id,
           (select id from public.chart_of_accounts where organization_id = v_doc.organization_id
             and account_code = '6130' and is_active and allow_posting)) else null end
   where id = v_doc.id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_doc.organization_id, v_doc.branch_id, auth.uid(), 'treasury.voucher.tender_bank_fees', 'cash_document_tenders', v_tender.id,
    jsonb_build_object('bank_fees', v_tender.bank_fees),
    jsonb_build_object('bank_fees', v_fees, 'document_bank_fees', v_sum));
end;
$function$;

create or replace function public.set_cash_document_tender_bank_fees(p_tender_id uuid, p_bank_fees numeric)
returns void
language sql
security invoker
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.set_cash_document_tender_bank_fees_impl(p_tender_id, p_bank_fees);
$function$;

revoke all on function private.set_cash_document_tender_bank_fees_impl(uuid, numeric) from public, anon;
grant execute on function private.set_cash_document_tender_bank_fees_impl(uuid, numeric) to authenticated;
revoke all on function public.set_cash_document_tender_bank_fees(uuid, numeric) from public, anon;
grant execute on function public.set_cash_document_tender_bank_fees(uuid, numeric) to authenticated;

-- Draft creation stores the fee of every source and mirrors the sum.
create or replace function private.create_cash_document_multi_tender_draft_impl(
 p_organization_id uuid,p_branch_id uuid,p_document_type text,p_document_number text,p_document_date date,
 p_party_id uuid,p_currency_code text,p_exchange_rate numeric,p_amount numeric,p_reference_number text,p_notes text,
 p_allocations jsonb,p_tenders jsonb
) returns uuid language plpgsql security definer set search_path='' as $function$
declare
 v_tender jsonb;v_first jsonb;v_count integer;v_sum numeric:=0;v_account_currency text;
 v_payment_method text;v_cash_box_id uuid;v_bank_account_id uuid;v_id uuid;
 v_fee numeric;v_fee_sum numeric:=0;v_amount numeric;v_fee_account uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('treasury.manage',p_branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if jsonb_typeof(coalesce(p_tenders,'[]'::jsonb))<>'array' then raise exception 'Tender lines must be an array' using errcode='22023'; end if;
 v_count:=jsonb_array_length(coalesce(p_tenders,'[]'::jsonb));
 if v_count<1 or v_count>20 then raise exception 'Add between 1 and 20 payment sources' using errcode='22023'; end if;
 for v_tender in select value from jsonb_array_elements(p_tenders) loop
  if coalesce((v_tender->>'amount')::numeric,0)<=0
    or coalesce(v_tender->>'payment_method','') not in ('cash','bank','check','wallet') then
    raise exception 'Tender method and amount are required' using errcode='22023';
  end if;
  if upper(coalesce(v_tender->>'currency_code',p_currency_code))<>upper(p_currency_code)
    or abs(coalesce((v_tender->>'exchange_rate')::numeric,p_exchange_rate)-p_exchange_rate)>0.00000001 then
    raise exception 'All tender sources must use the voucher currency and exchange rate' using errcode='22023';
  end if;
  v_amount:=(v_tender->>'amount')::numeric;
  v_fee:=coalesce(nullif(v_tender->>'bank_fees','')::numeric,0);
  if v_fee<0 then raise exception 'Bank fees cannot be negative' using errcode='23514'; end if;
  if v_fee>v_amount then raise exception 'Bank fees cannot exceed the bank source amount' using errcode='23514'; end if;
  if v_fee>0 and v_tender->>'payment_method'='cash' then
    raise exception 'Bank fees apply to bank or wallet sources only' using errcode='22023'; end if;
  if v_tender->>'payment_method'='cash' then
   if nullif(v_tender->>'cash_box_id','') is null or nullif(v_tender->>'bank_account_id','') is not null then
    raise exception 'Select one cash box for cash tender' using errcode='22023'; end if;
   select currency_code into v_account_currency from public.cash_boxes
    where id=(v_tender->>'cash_box_id')::uuid and branch_id=p_branch_id and is_active;
  else
   if nullif(v_tender->>'bank_account_id','') is null or nullif(v_tender->>'cash_box_id','') is not null then
    raise exception 'Select one bank account for bank/check/wallet tender' using errcode='22023'; end if;
   select currency_code into v_account_currency from public.bank_accounts
    where id=(v_tender->>'bank_account_id')::uuid and branch_id=p_branch_id and is_active;
  end if;
  if v_account_currency is null or v_account_currency<>upper(p_currency_code) then
   raise exception 'Every selected account must be active and use the voucher currency' using errcode='22023'; end if;
  v_sum:=v_sum+v_amount;
  v_fee_sum:=v_fee_sum+v_fee;
  if v_first is null then v_first:=v_tender; end if;
  v_account_currency:=null;
 end loop;
 if round(v_sum,2)<>round(p_amount,2) then raise exception 'Tender total must equal voucher amount' using errcode='23514'; end if;
 v_payment_method:=v_first->>'payment_method';
 v_cash_box_id:=case when v_payment_method='cash' then (v_first->>'cash_box_id')::uuid else null end;
 v_bank_account_id:=case when v_payment_method<>'cash' then (v_first->>'bank_account_id')::uuid else null end;
 v_id:=private.create_cash_document_draft_impl(
  p_organization_id,p_branch_id,p_document_type,p_document_number,p_document_date,p_party_id,
  v_payment_method,v_cash_box_id,v_bank_account_id,p_currency_code,p_exchange_rate,p_amount,
  p_reference_number,p_notes,p_allocations
 );
 for v_tender in select value from jsonb_array_elements(p_tenders) loop
  insert into public.cash_document_tenders(cash_document_id,payment_method,cash_box_id,bank_account_id,currency_code,exchange_rate,amount,reference_number,bank_fees)
  values(v_id,v_tender->>'payment_method',nullif(v_tender->>'cash_box_id','')::uuid,
   nullif(v_tender->>'bank_account_id','')::uuid,upper(p_currency_code),p_exchange_rate,
   (v_tender->>'amount')::numeric,nullif(trim(v_tender->>'reference_number'),''),
   coalesce(nullif(v_tender->>'bank_fees','')::numeric,0));
 end loop;
 if v_count>1 then
  update public.cash_documents set payment_method='mixed',cash_box_id=null,bank_account_id=null where id=v_id;
 end if;
 if v_fee_sum>0 then
  select id into v_fee_account from public.chart_of_accounts
   where organization_id=p_organization_id and account_code='6130' and is_active and allow_posting;
  update public.cash_documents set bank_fees=v_fee_sum, bank_fees_account_id=v_fee_account where id=v_id;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,p_branch_id,auth.uid(),'treasury.voucher.tenders.created','cash_documents',v_id,
  jsonb_build_object('tenders',p_tenders,'tender_count',v_count,'total',p_amount,'bank_fees',v_fee_sum));
 return v_id;
end;$function$;

CREATE OR REPLACE FUNCTION private.post_cash_document_impl(p_cash_document_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_doc public.cash_documents%rowtype;v_gl_account uuid;v_control_account uuid;v_journal uuid;
 v_base_amount numeric:=0;v_tender_base numeric;v_account_code text;v_lines jsonb:='[]'::jsonb;
 v_tender record;v_account record;v_tender_count integer:=0;v_account_count integer:=0;
 v_order public.production_orders%rowtype;v_job public.subcontract_jobs%rowtype;
 v_fee_account uuid;v_fee_base numeric:=0;v_fee_applied boolean:=false;
 v_tender_fee numeric:=0;v_fee_lines jsonb:='[]'::jsonb;v_fee_total numeric:=0;v_tender_fee_sum numeric:=0;
 v_cost_order boolean:=false;v_order_number text:='';
 v_accepted numeric:=0;v_rejected numeric:=0;v_first_receipt_date date;v_sold_raw numeric;v_sold_qty numeric:=0;v_onhand_qty numeric:=0;
 v_planned numeric:=0;v_total_received numeric:=0;v_denom numeric:=0;v_delta numeric:=0;
 v_onhand_amt numeric:=0;v_sold_amt numeric:=0;v_rejected_amt numeric:=0;v_wip_amt numeric:=0;v_stock_delta numeric:=0;
 v_acct uuid;v_cost_description text;v_cost_id uuid;v_adjust numeric;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Cash voucher not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',v_doc.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if not private.has_permission('accounting.journal.create',v_doc.branch_id) or not private.has_permission('accounting.journal.post',v_doc.branch_id) then
  raise exception 'Accounting journal create and post permissions are required' using errcode='42501'; end if;
 if v_doc.status<>'approved' then raise exception 'Only approved cash vouchers can be posted' using errcode='22023'; end if;
 perform private.validate_cash_document_allocations_with_gl_impl(v_doc.id);
 v_cost_order:=v_doc.document_type='payment' and (v_doc.production_order_id is not null or v_doc.subcontract_job_id is not null);
 select count(*) into v_account_count from public.cash_document_account_allocations where cash_document_id=v_doc.id;
 if not v_cost_order then
  if v_account_count=0 then
   v_account_code:=case when v_doc.document_type in ('receipt','customer_refund') then '1200' else '2100' end;
   select id into v_control_account from public.chart_of_accounts where organization_id=v_doc.organization_id and account_code=v_account_code and is_active and allow_posting;
   if v_control_account is null then raise exception 'Control account % is not configured',v_account_code using errcode='22023'; end if;
  elsif v_doc.document_type not in ('receipt','payment') then
   raise exception 'General ledger allocations are supported only for receipts and payments' using errcode='22023';
  end if;
 end if;
 if coalesce(v_doc.bank_fees,0)>0 then
  if v_doc.bank_fees>v_doc.amount then
   raise exception 'Bank fees cannot exceed the voucher amount' using errcode='23514'; end if;
  v_fee_account:=coalesce(v_doc.bank_fees_account_id,
   (select id from public.chart_of_accounts where organization_id=v_doc.organization_id
     and account_code='6130' and is_active and allow_posting));
  if v_fee_account is null then
   raise exception 'Bank charges account 6130 is not configured' using errcode='23514'; end if;
  v_fee_base:=round(v_doc.bank_fees*v_doc.exchange_rate,2);
 end if;
 select count(*) into v_tender_count from public.cash_document_tenders where cash_document_id=v_doc.id;
 if v_tender_count>0 then
  -- When the sources carry their own fees the document value is only a mirror:
  -- it must not be applied a second time anywhere.
  select coalesce(sum(t.bank_fees),0) into v_tender_fee_sum
    from public.cash_document_tenders t where t.cash_document_id=v_doc.id;
  if v_tender_fee_sum>0 then v_fee_base:=0; end if;
  for v_tender in
   select t.*,case when t.payment_method='cash' then cb.gl_account_id else ba.gl_account_id end as tender_gl_account
   from public.cash_document_tenders t
   left join public.cash_boxes cb on cb.id=t.cash_box_id and cb.branch_id=v_doc.branch_id and cb.is_active
   left join public.bank_accounts ba on ba.id=t.bank_account_id and ba.branch_id=v_doc.branch_id and ba.is_active
   where t.cash_document_id=v_doc.id order by t.created_at,t.id
  loop
   if v_tender.tender_gl_account is null then raise exception 'A tender source has no active GL account' using errcode='22023'; end if;
   if v_tender.currency_code<>v_doc.currency_code or abs(v_tender.exchange_rate-v_doc.exchange_rate)>0.00000001 then
    raise exception 'Tender currency or exchange rate does not match the voucher' using errcode='22023'; end if;
   v_tender_base:=round(v_tender.amount*v_tender.exchange_rate,2);
   v_base_amount:=v_base_amount+v_tender_base;
   v_tender_fee:=round(coalesce(v_tender.bank_fees,0)*v_tender.exchange_rate,2);
   if v_tender_fee=0 and not v_fee_applied and v_fee_base>0 and v_tender.payment_method<>'cash' then
    v_tender_fee:=v_fee_base; v_fee_applied:=true;
   end if;
   if v_tender_fee>0 then
    if v_tender.payment_method='cash' then
     raise exception 'Bank fees apply to bank or wallet sources only' using errcode='22023'; end if;
    if v_tender_fee>v_tender_base then
     raise exception 'Bank fees cannot exceed the bank source amount' using errcode='23514'; end if;
    if v_doc.document_type in ('receipt','supplier_refund') then v_tender_base:=v_tender_base-v_tender_fee;
    else v_tender_base:=v_tender_base+v_tender_fee; end if;
    v_fee_lines:=v_fee_lines||jsonb_build_array(jsonb_build_object(
     'account_id',v_fee_account,'debit',v_tender_fee,'credit',0,
     'currency_code',v_tender.currency_code,'exchange_rate',v_tender.exchange_rate,
     'description','Bank charges / '||v_doc.document_number));
    v_fee_total:=v_fee_total+v_tender_fee;
   end if;
   v_lines:=v_lines||jsonb_build_array(jsonb_build_object(
    'account_id',v_tender.tender_gl_account,
    'debit',case when v_doc.document_type in ('receipt','supplier_refund') then v_tender_base else 0 end,
    'credit',case when v_doc.document_type in ('payment','customer_refund') then v_tender_base else 0 end,
    'currency_code',v_tender.currency_code,'exchange_rate',v_tender.exchange_rate,
    'description',coalesce(v_tender.reference_number,v_doc.document_number)
   ));
  end loop;
  if round(v_base_amount,2)<>round(v_doc.amount*v_doc.exchange_rate,2) then
   raise exception 'Tender total does not match the voucher amount' using errcode='23514'; end if;
  if v_fee_base>0 and not v_fee_applied then
   raise exception 'Bank fees need a bank or wallet source' using errcode='22023'; end if;
  if v_fee_total>0 then
   v_lines:=v_lines||v_fee_lines;
  end if;
 else
  if v_doc.payment_method='cash' then
   select gl_account_id into v_gl_account from public.cash_boxes where id=v_doc.cash_box_id and branch_id=v_doc.branch_id and is_active;
  else
   select gl_account_id into v_gl_account from public.bank_accounts where id=v_doc.bank_account_id and branch_id=v_doc.branch_id and is_active;
  end if;
  if v_gl_account is null then raise exception 'Cash/bank GL account is not configured' using errcode='22023'; end if;
  if v_fee_base>0 and v_doc.payment_method='cash' then
   raise exception 'Bank fees apply to bank or wallet vouchers only' using errcode='22023'; end if;
  v_fee_total:=v_fee_base;
  v_base_amount:=round(v_doc.amount*v_doc.exchange_rate,2);
  if v_fee_base>0 then
   if v_fee_base>v_base_amount then
    raise exception 'Bank fees cannot exceed the bank source amount' using errcode='23514'; end if;
   if v_doc.document_type in ('receipt','supplier_refund') then
    v_lines:=jsonb_build_array(jsonb_build_object(
     'account_id',v_gl_account,'debit',v_base_amount-v_fee_base,'credit',0,
     'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,'description',v_doc.document_number));
   else
    v_lines:=jsonb_build_array(jsonb_build_object(
     'account_id',v_gl_account,'debit',0,'credit',v_base_amount+v_fee_base,
     'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,'description',v_doc.document_number));
   end if;
   v_lines:=v_lines||jsonb_build_array(jsonb_build_object(
    'account_id',v_fee_account,'debit',v_fee_base,'credit',0,
    'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,
    'description','Bank charges / '||v_doc.document_number));
  else
   v_lines:=jsonb_build_array(jsonb_build_object(
    'account_id',v_gl_account,
    'debit',case when v_doc.document_type in ('receipt','supplier_refund') then v_base_amount else 0 end,
    'credit',case when v_doc.document_type in ('payment','customer_refund') then v_base_amount else 0 end,
    'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,'description',v_doc.document_number
   ));
  end if;
 end if;
 if v_cost_order then
  if v_base_amount<=0 then raise exception 'Voucher base amount must be positive' using errcode='22023'; end if;
  if v_doc.production_order_id is not null then
   select * into v_order from public.production_orders where id=v_doc.production_order_id for update;
   if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
   v_order_number:=v_order.order_number;
   select coalesce(sum(accepted_quantity),0),coalesce(sum(rejected_quantity),0),min(receipt_date)
     into v_accepted,v_rejected,v_first_receipt_date
     from public.production_receipts where production_order_id=v_order.id;
   if v_accepted=0 and v_rejected=0 and v_order.status='completed' then
    v_accepted:=coalesce(v_order.produced_quantity,0);
    v_rejected:=coalesce(v_order.rejected_quantity,0);
   end if;
   if v_first_receipt_date is not null and v_accepted>0 then
    select greatest(0,
      coalesce(sum(case when sm.movement_type in ('sales_invoice','sales_delivery') then sm.quantity_out else 0 end),0)
      - coalesce(sum(case when sm.quantity_in>0
          and not (sm.movement_type='production_receipt' and sm.production_order_id=v_order.id)
        then sm.quantity_in else 0 end),0)
    ) into v_sold_raw
    from public.stock_movements sm
    where sm.organization_id=v_order.organization_id
      and sm.product_id=v_order.product_id
      and sm.variant_id is not distinct from v_order.variant_id
      and sm.warehouse_id in (select pr.warehouse_id from public.production_receipts pr where pr.production_order_id=v_order.id)
      and sm.movement_date>=v_first_receipt_date::timestamptz;
    v_sold_qty:=least(v_accepted,coalesce(v_sold_raw,0));
   end if;
   v_onhand_qty:=greatest(0,v_accepted-v_sold_qty);
   v_planned:=v_order.planned_quantity;
  else
   select * into v_job from public.subcontract_jobs where id=v_doc.subcontract_job_id for update;
   if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
   v_order_number:=v_job.job_number;
   select coalesce(sum(accepted_quantity),0),coalesce(sum(rejected_quantity),0),min(receipt_date)
     into v_accepted,v_rejected,v_first_receipt_date
     from public.subcontract_job_receipts where subcontract_job_id=v_job.id;
   if v_accepted=0 and v_rejected=0 and v_job.status='completed' then
    v_accepted:=coalesce(v_job.received_quantity,0);
    v_rejected:=0;
   end if;
   if v_first_receipt_date is not null and v_accepted>0 then
    select greatest(0,
      coalesce(sum(case when sm.movement_type in ('sales_invoice','sales_delivery') then sm.quantity_out else 0 end),0)
      - coalesce(sum(case when sm.quantity_in>0
          and not (sm.movement_type='subcontract_receipt' and sm.subcontract_job_id=v_job.id)
        then sm.quantity_in else 0 end),0)
    ) into v_sold_raw
    from public.stock_movements sm
    where sm.organization_id=v_job.organization_id
      and sm.product_id=v_job.product_id
      and sm.variant_id is not distinct from v_job.variant_id
      and sm.warehouse_id in (select sr.warehouse_id from public.subcontract_job_receipts sr where sr.subcontract_job_id=v_job.id)
      and sm.movement_date>=v_first_receipt_date::timestamptz;
    v_sold_qty:=least(v_accepted,coalesce(v_sold_raw,0));
   end if;
   v_onhand_qty:=greatest(0,v_accepted-v_sold_qty);
   v_planned:=v_job.planned_quantity;
  end if;
  if coalesce(v_planned,0)<=0 then raise exception 'Cost order planned quantity is invalid' using errcode='22023'; end if;
  v_total_received:=v_accepted+v_rejected;
  if v_total_received<=0 then
   v_wip_amt:=v_base_amount;
  else
   v_denom:=greatest(v_planned,v_total_received);
   v_delta:=v_base_amount/v_denom;
   if v_onhand_qty>0 then v_onhand_amt:=round(v_onhand_qty*v_delta,2); end if;
   if v_sold_qty>0 then v_sold_amt:=round(v_sold_qty*v_delta,2); end if;
   if v_rejected>0 then v_rejected_amt:=round(v_rejected*v_delta,2); end if;
   v_wip_amt:=v_base_amount-v_onhand_amt-v_sold_amt-v_rejected_amt;
   if v_wip_amt<0 then
    v_adjust:=-v_wip_amt;
    if v_onhand_amt>0 then v_tender_base:=least(v_onhand_amt,v_adjust);v_onhand_amt:=v_onhand_amt-v_tender_base;v_adjust:=v_adjust-v_tender_base; end if;
    if v_adjust>0 and v_sold_amt>0 then v_tender_base:=least(v_sold_amt,v_adjust);v_sold_amt:=v_sold_amt-v_tender_base;v_adjust:=v_adjust-v_tender_base; end if;
    if v_adjust>0 and v_rejected_amt>0 then v_tender_base:=least(v_rejected_amt,v_adjust);v_rejected_amt:=v_rejected_amt-v_tender_base;v_adjust:=v_adjust-v_tender_base; end if;
    v_wip_amt:=v_base_amount-v_onhand_amt-v_sold_amt-v_rejected_amt;
   end if;
  end if;
  if v_onhand_amt>0 then
   select id into v_acct from public.chart_of_accounts where organization_id=v_doc.organization_id and account_code='1320' and is_active and allow_posting;
   if v_acct is null then raise exception 'Manufacturing debit account 1320 is not configured' using errcode='23514'; end if;
   v_lines:=v_lines||jsonb_build_array(jsonb_build_object(
    'account_id',v_acct,'debit',v_onhand_amt,'credit',0,
    'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,
    'description','Production cost (on-hand) / '||v_order_number||' / '||v_doc.document_number));
  end if;
  if v_sold_amt>0 then
   select id into v_acct from public.chart_of_accounts where organization_id=v_doc.organization_id and account_code='7350' and is_active and allow_posting;
   if v_acct is null then raise exception 'Manufacturing debit account 7350 is not configured' using errcode='23514'; end if;
   v_lines:=v_lines||jsonb_build_array(jsonb_build_object(
    'account_id',v_acct,'debit',v_sold_amt,'credit',0,
    'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,
    'description','Production cost variance on sold units / '||v_order_number||' / '||v_doc.document_number));
  end if;
  if v_rejected_amt>0 then
   select id into v_acct from public.chart_of_accounts where organization_id=v_doc.organization_id and account_code='7300' and is_active and allow_posting;
   if v_acct is null then raise exception 'Manufacturing debit account 7300 is not configured' using errcode='23514'; end if;
   v_lines:=v_lines||jsonb_build_array(jsonb_build_object(
    'account_id',v_acct,'debit',v_rejected_amt,'credit',0,
    'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,
    'description','Production cost (waste) / '||v_order_number||' / '||v_doc.document_number));
  end if;
  if v_wip_amt>0 then
   select id into v_acct from public.chart_of_accounts where organization_id=v_doc.organization_id and account_code='1310' and is_active and allow_posting;
   if v_acct is null then raise exception 'Manufacturing debit account 1310 is not configured' using errcode='23514'; end if;
   v_lines:=v_lines||jsonb_build_array(jsonb_build_object(
    'account_id',v_acct,'debit',v_wip_amt,'credit',0,
    'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,
    'description','Production cost / '||v_order_number||' / '||v_doc.document_number));
  end if;
 elsif v_account_count>0 then
  for v_account in select a.account_id,a.allocated_amount,a.memo from public.cash_document_account_allocations a where a.cash_document_id=v_doc.id order by a.created_at,a.id for update
  loop
   v_tender_base:=round(v_account.allocated_amount*v_doc.exchange_rate,2);
   v_lines:=v_lines||jsonb_build_array(jsonb_build_object(
    'account_id',v_account.account_id,
    'debit',case when v_doc.document_type='payment' then v_tender_base else 0 end,
    'credit',case when v_doc.document_type='receipt' then v_tender_base else 0 end,
    'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,
    'description',coalesce(v_account.memo,v_doc.document_number)
   ));
  end loop;
 else
  v_lines:=v_lines||jsonb_build_array(jsonb_build_object(
   'account_id',v_control_account,
   'debit',case when v_doc.document_type in ('payment','customer_refund') then v_base_amount else 0 end,
   'credit',case when v_doc.document_type in ('receipt','supplier_refund') then v_base_amount else 0 end,
   'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,'description',v_doc.document_number,
   'party_id',coalesce(v_doc.party_id::text,'')
  ));
 end if;

 if v_doc.document_type in ('payment','customer_refund') then
  for v_tender in
   select (entry.value->>'account_id')::uuid as account_id,
          upper(entry.value->>'currency_code') as currency_code,
          sum((entry.value->>'credit')::numeric /
              nullif((entry.value->>'exchange_rate')::numeric,0)) as amount
   from jsonb_array_elements(v_lines) as entry(value)
   where coalesce((entry.value->>'credit')::numeric,0)>0
   group by (entry.value->>'account_id')::uuid,upper(entry.value->>'currency_code')
  loop
   perform private.assert_treasury_source_balance(
    v_doc.branch_id,v_tender.account_id,v_tender.currency_code,v_doc.document_date,v_tender.amount
   );
  end loop;
 end if;
 v_journal:=private.create_journal_draft_impl(v_doc.organization_id,v_doc.branch_id,
  'JV-'||v_doc.document_number,v_doc.document_date,
  case when v_doc.document_type in ('receipt','supplier_refund') then 'Cash receipt ' else 'Cash payment ' end||v_doc.document_number,v_lines);
 perform private.post_journal_impl(v_journal);
 update public.cash_documents set status='posted',journal_id=v_journal,posted_at=now(),
  bank_fees=case when v_tender_count>0 then coalesce((select sum(t.bank_fees) from public.cash_document_tenders t where t.cash_document_id=v_doc.id),0) else bank_fees end,
  bank_fees_account_id=coalesce(v_fee_account,bank_fees_account_id) where id=v_doc.id;
 if v_cost_order then
  v_cost_description:='Cash payment voucher '||v_doc.document_number
   ||coalesce(' / '||nullif(trim(v_doc.reference_number),''),'');
  perform set_config('erp.voucher_cost_journal',v_journal::text,true);
  if v_doc.production_order_id is not null then
   insert into public.production_cost_entries(
    production_order_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by,branch_id,journal_id
   ) values(
    v_order.id,'other',v_cost_description,v_doc.amount,v_doc.currency_code,v_doc.exchange_rate,
    v_doc.document_date,auth.uid(),v_doc.branch_id,v_journal
   ) returning id into v_cost_id;
  else
   insert into public.subcontract_job_costs(
    subcontract_job_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by,branch_id,journal_id
   ) values(
    v_job.id,'other',v_cost_description,v_doc.amount,v_doc.currency_code,v_doc.exchange_rate,
    v_doc.document_date,auth.uid(),v_doc.branch_id,v_journal
   ) returning id into v_cost_id;
  end if;
  perform set_config('erp.voucher_cost_journal','',true);
  if v_accepted>0 and v_onhand_qty>0 then
   v_stock_delta:=round(v_delta*v_onhand_qty/v_accepted,4);
   if v_doc.production_order_id is not null then
    update public.stock_movements set unit_cost=unit_cost+v_stock_delta
     where production_order_id=v_order.id and movement_type='production_receipt';
   else
    update public.stock_movements set unit_cost=unit_cost+v_stock_delta
     where subcontract_job_id=v_job.id and movement_type='subcontract_receipt';
   end if;
  end if;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.posted','cash_documents',v_doc.id,
  jsonb_build_object('status','approved'),
  jsonb_build_object('status','posted','journal_id',v_journal,'base_amount',v_base_amount,
   'production_order_id',v_doc.production_order_id,'subcontract_job_id',v_doc.subcontract_job_id,
   'cost_entry_id',v_cost_id,'bank_fees',v_doc.bank_fees,'bank_fees_base',v_fee_base));
 return v_journal;
end;$function$;

CREATE OR REPLACE FUNCTION private.edit_posted_cash_document_impl(p_cash_document_id uuid, p_party_id uuid, p_cash_box_id uuid, p_bank_account_id uuid, p_document_date date, p_amount numeric, p_reference_number text, p_notes text, p_reason text, p_bank_fees numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_doc public.cash_documents%rowtype;
  v_journal public.journals%rowtype;
  v_new_party uuid;
  v_new_cash uuid;
  v_new_bank uuid;
  v_new_date date;
  v_new_amount numeric;
  v_new_fees numeric;
  v_fee_account uuid;
  v_fee_base numeric := 0;
  v_fee_applied boolean := false;
  v_tender_count integer := 0;
  v_tender_sum numeric := 0;
  v_alloc_count integer := 0;
  v_alloc_sum numeric := 0;
  v_gl_count integer := 0;
  v_gl_sum numeric := 0;
  v_invoice public.documents%rowtype;
  v_invoice_total numeric;
  v_paid_others numeric;
  v_alloc_row public.cash_document_allocations%rowtype;
  v_period_count integer;
  v_reversal_id uuid;
  v_reversal_number text;
  v_adjusted_id uuid;
  v_adjusted_number text;
  v_gl_account uuid;
  v_control_account uuid;
  v_account_code text;
  v_base_amount numeric := 0;
  v_tender_base numeric;
  v_lines jsonb := '[]'::jsonb;
  v_tender record;
  v_account record;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the posted voucher is required' using errcode = '22023';
  end if;
  select * into v_doc from public.cash_documents where id = p_cash_document_id for update;
  if not found then raise exception 'Cash voucher not found' using errcode = 'P0002'; end if;
  if v_doc.status <> 'posted' then
    raise exception 'Only posted cash vouchers can be edited here; use the draft editor for drafts' using errcode = '22023';
  end if;
  if not private.has_permission('treasury.manage', v_doc.branch_id)
     or not private.has_permission('accounting.journal.create', v_doc.branch_id)
     or not private.has_permission('accounting.journal.post', v_doc.branch_id) then
    raise exception 'Treasury management and journal create/post permissions are required' using errcode = '42501';
  end if;
  if v_doc.journal_id is null then
    raise exception 'Posted voucher journal link is missing' using errcode = '23514';
  end if;
  select * into v_journal from public.journals where id = v_doc.journal_id for update;
  if not found or v_journal.status <> 'posted' or v_journal.reversal_of is not null then
    raise exception 'The original posted journal is missing or is not editable' using errcode = '23514';
  end if;
  if exists (select 1 from public.journals where reversal_of = v_journal.id) then
    raise exception 'A reversed journal cannot be edited' using errcode = '23514';
  end if;
  select count(*), coalesce(sum(amount), 0) into v_tender_count, v_tender_sum
  from public.cash_document_tenders where cash_document_id = v_doc.id;
  select count(*), coalesce(sum(allocated_amount), 0) into v_alloc_count, v_alloc_sum
  from public.cash_document_allocations where cash_document_id = v_doc.id;
  select count(*), coalesce(sum(allocated_amount), 0) into v_gl_count, v_gl_sum
  from public.cash_document_account_allocations where cash_document_id = v_doc.id;

  v_new_party := coalesce(p_party_id, v_doc.party_id);
  v_new_cash := coalesce(p_cash_box_id, v_doc.cash_box_id);
  v_new_bank := coalesce(p_bank_account_id, v_doc.bank_account_id);
  v_new_date := coalesce(p_document_date, v_doc.document_date);
  v_new_amount := coalesce(p_amount, v_doc.amount);
  v_new_fees := coalesce(p_bank_fees, coalesce(v_doc.bank_fees, 0));
  if v_new_fees < 0 then
    raise exception 'Bank fees cannot be negative' using errcode = '23514';
  end if;
  if v_new_fees > 0 and v_doc.payment_method = 'cash' then
    raise exception 'Bank fees apply to bank or wallet vouchers only' using errcode = '22023';
  end if;
  if v_new_fees > coalesce(v_new_amount, 0) then
    raise exception 'Bank fees cannot exceed the voucher amount' using errcode = '23514';
  end if;
  if v_new_fees > 0 then
    v_fee_account := coalesce(v_doc.bank_fees_account_id,
      (select id from public.chart_of_accounts where organization_id = v_doc.organization_id
        and account_code = '6130' and is_active and allow_posting));
    if v_fee_account is null then
      raise exception 'Bank charges account 6130 is not configured' using errcode = '23514';
    end if;
    v_fee_base := round(v_new_fees * v_doc.exchange_rate, 2);
  end if;
  if v_new_amount is null or v_new_amount <= 0 then
    raise exception 'Voucher amount must be greater than zero' using errcode = '22023';
  end if;

  if v_new_party is distinct from v_doc.party_id then
    if v_alloc_count > 0 then
      raise exception 'لا يمكن تغيير الطرف: هذا السند موزع على فواتير الطرف الحالي؛ عدّل توزيع السند على فاتورة الطرف الجديد أولاً' using errcode = 'P0001';
    end if;
    if v_gl_count > 0 then
      raise exception 'لا يمكن تغيير الطرف: هذا السند موزع على حسابات دفترية بلا طرف؛ غيّر طريقة التوزيع أولاً' using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.parties pt
      where pt.id = v_new_party and pt.organization_id = v_doc.organization_id and pt.is_active
        and case when v_doc.document_type in ('receipt', 'customer_refund')
                 then pt.party_kind in ('customer', 'both')
                 else pt.party_kind in ('supplier', 'both', 'subcontractor') end) then
      raise exception 'لا يمكن التعديل: الطرف الجديد غير موجود أو غير مفعّل أو لا يناسب نوع السند' using errcode = 'P0001';
    end if;
  end if;

  if v_tender_count > 0
     and (v_new_cash is distinct from v_doc.cash_box_id or v_new_bank is distinct from v_doc.bank_account_id) then
    raise exception 'لا يمكن تغيير مصدر السند: السند متعدد المصادر ومصادره معرفة في بنوده؛ عدّل المصادر من مسودة قبل الترحيل' using errcode = 'P0001';
  end if;
  if v_tender_count = 0 then
    if v_doc.payment_method = 'cash' then
      if v_new_cash is null or v_new_bank is not null then
        raise exception 'لا يمكن التعديل: سند نقدي يجب أن يرتبط بخزينة واحدة فقط' using errcode = 'P0001';
      end if;
      if not exists (select 1 from public.cash_boxes cb
        where cb.id = v_new_cash and cb.branch_id = v_doc.branch_id and cb.is_active
          and cb.currency_code = v_doc.currency_code) then
        raise exception 'لا يمكن التعديل: الخزينة المختارة غير مفعّلة في هذا الفرع أو عملتها مختلفة' using errcode = 'P0001';
      end if;
    else
      if v_new_bank is null or v_new_cash is not null then
        raise exception 'لا يمكن التعديل: السند البنكي يجب أن يرتبط بحساب بنكي واحد فقط' using errcode = 'P0001';
      end if;
      if not exists (select 1 from public.bank_accounts ba
        where ba.id = v_new_bank and ba.branch_id = v_doc.branch_id and ba.is_active
          and ba.currency_code = v_doc.currency_code) then
        raise exception 'لا يمكن التعديل: الحساب البنكي المختار غير مفعّل في هذا الفرع أو عملته مختلفة' using errcode = 'P0001';
      end if;
    end if;
  end if;

  if v_tender_count > 0 and round(v_tender_sum, 2) <> round(v_new_amount, 2) then
    if v_tender_count <> 1 then
      raise exception 'لا يمكن تغيير مبلغ سند متعدد المصادر؛ عدّل بنود المصادر أولاً' using errcode = 'P0001';
    end if;
  end if;
  if v_alloc_count > 0 and round(v_alloc_sum, 2) <> round(v_new_amount, 2) and v_alloc_count <> 1 then
    raise exception 'لا يمكن تغيير مبلغ سند موزع على أكثر من فاتورة؛ أعد توزيع السند أولاً' using errcode = 'P0001';
  end if;
  if v_gl_count > 0 and round(v_gl_sum, 2) <> round(v_new_amount, 2) and v_gl_count <> 1 then
    raise exception 'لا يمكن تغيير مبلغ سند موزع على أكثر من حساب؛ أعد توزيع السند أولاً' using errcode = 'P0001';
  end if;
  if v_alloc_count = 1 and round(v_alloc_sum, 2) <> round(v_new_amount, 2) then
    select * into v_alloc_row from public.cash_document_allocations
    where cash_document_id = v_doc.id for update;
    select * into v_invoice from public.documents d
    where d.id = v_alloc_row.invoice_document_id and d.organization_id = v_doc.organization_id
      and d.branch_id = v_doc.branch_id and d.party_id = v_new_party
      and d.status = 'posted' and d.currency_code = v_doc.currency_code for update;
    if not found then
      raise exception 'لا يمكن التعديل: الفاتورة المرتبطة بالسند غير مرحلة أو لا تتبع الطرف أو عملتها مختلفة' using errcode = 'P0001';
    end if;
    select coalesce(sum(dl.line_total), 0) - coalesce(v_invoice.header_discount_amount, 0)
      into v_invoice_total from public.document_lines dl where dl.document_id = v_invoice.id;
    select coalesce(sum(a.allocated_amount), 0) into v_paid_others
    from public.cash_document_allocations a
    join public.cash_documents cd on cd.id = a.cash_document_id
    where a.invoice_document_id = v_invoice.id and cd.status <> 'cancelled' and cd.id <> v_doc.id;
    if v_new_amount > v_invoice_total - v_paid_others + 0.005 then
      raise exception 'لا يمكن التعديل: المبلغ الجديد % يتجاوز المستحق المتبقي على الفاتورة المرتبطة %',
        v_new_amount, greatest(v_invoice_total - v_paid_others, 0) using errcode = 'P0001';
    end if;
  end if;

  perform fp.id from public.financial_periods fp
  where fp.organization_id = v_doc.organization_id
    and v_new_date between fp.start_date and fp.end_date for share;
  select count(*) into v_period_count
  from public.financial_periods fp
  where fp.organization_id = v_doc.organization_id
    and v_new_date between fp.start_date and fp.end_date and fp.status = 'open';
  if v_period_count <> 1 then
    raise exception 'لا يمكن التعديل: تاريخ السند المعدّل يجب أن يقع في فترة مالية مفتوحة واحدة' using errcode = 'P0001';
  end if;

  v_reversal_number := 'REV-' || to_char(v_new_date, 'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.journals(
    organization_id, branch_id, journal_number, journal_date, description,
    status, created_by, reversal_of
  ) values (
    v_doc.organization_id, v_doc.branch_id, v_reversal_number, v_new_date,
    'Reversal of ' || v_journal.journal_number || ' — ' || trim(p_reason),
    'draft', auth.uid(), v_journal.id
  ) returning id into v_reversal_id;
  insert into public.journal_lines(
    journal_id, account_code, account_id, cost_center_id, party_id, description,
    debit, credit, currency_code, exchange_rate
  )
  select v_reversal_id, ca.account_code, jl.account_id, jl.cost_center_id, jl.party_id,
         'Reversal: ' || coalesce(jl.description, v_journal.description, v_journal.journal_number),
         jl.credit, jl.debit, jl.currency_code, jl.exchange_rate
  from public.journal_lines jl
  join public.chart_of_accounts ca on ca.id = jl.account_id
  where jl.journal_id = v_journal.id and ca.organization_id = v_journal.organization_id;
  if (select count(*) from public.journal_lines where journal_id = v_reversal_id) < 2 then
    raise exception 'The original journal has no reversible lines' using errcode = '23514';
  end if;
  perform private.post_journal_impl(v_reversal_id);
  if v_tender_count = 1 and round(v_tender_sum, 2) <> round(v_new_amount, 2) then
    update public.cash_document_tenders set amount = v_new_amount where cash_document_id = v_doc.id;
  end if;
  if v_alloc_count = 1 and round(v_alloc_sum, 2) <> round(v_new_amount, 2) then
    update public.cash_document_allocations set allocated_amount = v_new_amount where cash_document_id = v_doc.id;
  end if;
  if v_gl_count = 1 and round(v_gl_sum, 2) <> round(v_new_amount, 2) then
    update public.cash_document_account_allocations set allocated_amount = v_new_amount where cash_document_id = v_doc.id;
  end if;

  update public.cash_documents
     set party_id = v_new_party,
         cash_box_id = v_new_cash,
         bank_account_id = v_new_bank,
         document_date = v_new_date,
         amount = v_new_amount,
         bank_fees = v_new_fees,
         bank_fees_account_id = coalesce(v_fee_account, bank_fees_account_id),
         reference_number = case when p_reference_number is null then reference_number else nullif(trim(p_reference_number), '') end,
         notes = case when p_notes is null then notes else nullif(trim(p_notes), '') end
   where id = v_doc.id;

  perform private.validate_cash_document_allocations_with_gl_impl(v_doc.id);

  if v_gl_count = 0 then
    v_account_code := case when v_doc.document_type in ('receipt', 'customer_refund') then '1200' else '2100' end;
    select id into v_control_account from public.chart_of_accounts
    where organization_id = v_doc.organization_id and account_code = v_account_code and is_active and allow_posting;
    if v_control_account is null then
      raise exception 'لا يمكن التعديل: حساب التحكم % غير مهيأ في دليل الحسابات', v_account_code using errcode = 'P0001';
    end if;
  elsif v_doc.document_type not in ('receipt', 'payment') then
    raise exception 'General ledger allocations are supported only for receipts and payments' using errcode = '22023';
  end if;

  if exists (select 1 from public.cash_document_tenders where cash_document_id = v_doc.id) then
    update public.cash_document_tenders t set bank_fees = 0 where t.cash_document_id = v_doc.id;
    update public.cash_document_tenders t set bank_fees = v_new_fees
      where t.id = (select t2.id from public.cash_document_tenders t2
        where t2.cash_document_id = v_doc.id and t2.payment_method <> 'cash'
        order by t2.created_at, t2.id limit 1);
  end if;
  if v_tender_count > 0 then
    for v_tender in
      select t.*, case when t.payment_method = 'cash' then cb.gl_account_id else ba.gl_account_id end as tender_gl_account
      from public.cash_document_tenders t
      left join public.cash_boxes cb on cb.id = t.cash_box_id and cb.branch_id = v_doc.branch_id and cb.is_active
      left join public.bank_accounts ba on ba.id = t.bank_account_id and ba.branch_id = v_doc.branch_id and ba.is_active
      where t.cash_document_id = v_doc.id order by t.created_at, t.id
    loop
      if v_tender.tender_gl_account is null then
        raise exception 'A tender source has no active GL account' using errcode = '22023';
      end if;
      if v_tender.currency_code <> v_doc.currency_code or abs(v_tender.exchange_rate - v_doc.exchange_rate) > 0.00000001 then
        raise exception 'Tender currency or exchange rate does not match the voucher' using errcode = '22023';
      end if;
      v_tender_base := round(v_tender.amount * v_tender.exchange_rate, 2);
      v_base_amount := v_base_amount + v_tender_base;
      if v_fee_base > 0 and not v_fee_applied and v_tender.payment_method <> 'cash' then
        if v_fee_base > v_tender_base then
          raise exception 'Bank fees cannot exceed the bank source amount' using errcode = '23514';
        end if;
        if v_doc.document_type in ('receipt', 'supplier_refund') then v_tender_base := v_tender_base - v_fee_base;
        else v_tender_base := v_tender_base + v_fee_base; end if;
        v_fee_applied := true;
      end if;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', v_tender.tender_gl_account,
        'debit', case when v_doc.document_type in ('receipt', 'supplier_refund') then v_tender_base else 0 end,
        'credit', case when v_doc.document_type in ('payment', 'customer_refund') then v_tender_base else 0 end,
        'currency_code', v_tender.currency_code, 'exchange_rate', v_tender.exchange_rate,
        'description', coalesce(v_tender.reference_number, v_doc.document_number)));
    end loop;
    if round(v_base_amount, 2) <> round(v_new_amount * v_doc.exchange_rate, 2) then
      raise exception 'Tender total does not match the voucher amount' using errcode = '23514';
    end if;
    if v_fee_base > 0 and not v_fee_applied then
      raise exception 'Bank fees need a bank or wallet source' using errcode = '22023';
    end if;
    if v_fee_base > 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', v_fee_account, 'debit', v_fee_base, 'credit', 0,
        'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate,
        'description', 'Bank charges / ' || v_doc.document_number));
    end if;
  else
    if v_doc.payment_method = 'cash' then
      select gl_account_id into v_gl_account from public.cash_boxes
      where id = v_new_cash and branch_id = v_doc.branch_id and is_active;
    else
      select gl_account_id into v_gl_account from public.bank_accounts
      where id = v_new_bank and branch_id = v_doc.branch_id and is_active;
    end if;
    if v_gl_account is null then
      raise exception 'لا يمكن التعديل: مصدر الخزينة أو البنك المختار بلا حساب دفتري مهيأ' using errcode = 'P0001';
    end if;
    v_base_amount := round(v_new_amount * v_doc.exchange_rate, 2);
    if v_fee_base > 0 then
      if v_fee_base > v_base_amount then
        raise exception 'Bank fees cannot exceed the bank source amount' using errcode = '23514';
      end if;
      if v_doc.document_type in ('receipt', 'supplier_refund') then
        v_lines := jsonb_build_array(jsonb_build_object(
          'account_id', v_gl_account, 'debit', v_base_amount - v_fee_base, 'credit', 0,
          'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate, 'description', v_doc.document_number));
      else
        v_lines := jsonb_build_array(jsonb_build_object(
          'account_id', v_gl_account, 'debit', 0, 'credit', v_base_amount + v_fee_base,
          'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate, 'description', v_doc.document_number));
      end if;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', v_fee_account, 'debit', v_fee_base, 'credit', 0,
        'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate,
        'description', 'Bank charges / ' || v_doc.document_number));
    else
      v_lines := jsonb_build_array(jsonb_build_object(
        'account_id', v_gl_account,
        'debit', case when v_doc.document_type in ('receipt', 'supplier_refund') then v_base_amount else 0 end,
        'credit', case when v_doc.document_type in ('payment', 'customer_refund') then v_base_amount else 0 end,
        'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate, 'description', v_doc.document_number));
    end if;
  end if;
  if v_gl_count > 0 then
    for v_account in
      select a.account_id, a.allocated_amount, a.memo
      from public.cash_document_account_allocations a
      where a.cash_document_id = v_doc.id order by a.created_at, a.id for update
    loop
      v_tender_base := round(v_account.allocated_amount * v_doc.exchange_rate, 2);
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', v_account.account_id,
        'debit', case when v_doc.document_type = 'payment' then v_tender_base else 0 end,
        'credit', case when v_doc.document_type = 'receipt' then v_tender_base else 0 end,
        'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate,
        'description', coalesce(v_account.memo, v_doc.document_number)));
    end loop;
  else
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'account_id', v_control_account,
      'debit', case when v_doc.document_type in ('payment', 'supplier_refund') then v_base_amount else 0 end,
      'credit', case when v_doc.document_type in ('receipt', 'customer_refund') then v_base_amount else 0 end,
      'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate, 'description', v_doc.document_number,
      'party_id', coalesce(v_new_party::text, '')));
  end if;

  if v_doc.document_type in ('payment', 'customer_refund') then
    for v_tender in
      select (entry.value->>'account_id')::uuid as account_id,
             upper(entry.value->>'currency_code') as currency_code,
             sum((entry.value->>'credit')::numeric / nullif((entry.value->>'exchange_rate')::numeric, 0)) as amount
      from jsonb_array_elements(v_lines) as entry(value)
      where coalesce((entry.value->>'credit')::numeric, 0) > 0
      group by (entry.value->>'account_id')::uuid, upper(entry.value->>'currency_code')
    loop
      perform private.assert_treasury_source_balance(
        v_doc.branch_id, v_tender.account_id, v_tender.currency_code, v_new_date, v_tender.amount);
    end loop;
  end if;

  v_adjusted_number := 'JV-' || v_doc.document_number || '-ADJ-'
    || to_char(v_new_date, 'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  v_adjusted_id := private.create_journal_draft_impl(
    v_doc.organization_id, v_doc.branch_id, v_adjusted_number, v_new_date,
    case when v_doc.document_type in ('receipt', 'supplier_refund') then 'Cash receipt ' else 'Cash payment ' end
      || v_doc.document_number || ' (adjusted) — ' || trim(p_reason),
    v_lines);
  perform private.post_journal_impl(v_adjusted_id);

  update public.cash_documents
     set status = 'posted', journal_id = v_adjusted_id, posted_at = now()
   where id = v_doc.id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_doc.organization_id, v_doc.branch_id, auth.uid(), 'journal.reversed', 'journals', v_journal.id,
    jsonb_build_object('journal_number', v_journal.journal_number, 'status', 'posted'),
    jsonb_build_object('reversal_journal_id', v_reversal_id, 'reversal_date', v_new_date, 'reason', trim(p_reason)));
  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_doc.organization_id, v_doc.branch_id, auth.uid(), 'treasury.voucher.edited', 'cash_documents', v_doc.id,
    jsonb_build_object('party_id', v_doc.party_id, 'cash_box_id', v_doc.cash_box_id, 'bank_account_id', v_doc.bank_account_id,
      'document_date', v_doc.document_date, 'amount', v_doc.amount, 'journal_id', v_journal.id),
    jsonb_build_object('party_id', v_new_party, 'cash_box_id', v_new_cash, 'bank_account_id', v_new_bank,
      'document_date', v_new_date, 'amount', v_new_amount, 'journal_id', v_adjusted_id,
      'bank_fees', v_new_fees, 'reversal_journal_id', v_reversal_id, 'reason', trim(p_reason)));
end;
$function$;

revoke all on function private.post_cash_document_impl(uuid) from public, anon;
grant execute on function private.post_cash_document_impl(uuid) to authenticated;
revoke all on function private.edit_posted_cash_document_impl(uuid, uuid, uuid, uuid, date, numeric, text, text, text, numeric) from public, anon;
grant execute on function private.edit_posted_cash_document_impl(uuid, uuid, uuid, uuid, date, numeric, text, text, text, numeric) to authenticated;
