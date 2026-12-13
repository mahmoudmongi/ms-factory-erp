-- FIX (accounting audit ACC-H12 + management questions Q5/Q6, 2026-12-13):
-- a payment/receipt voucher could previously ONLY be settled against posted
-- invoices (or against a non-control GL account with no party). That made
-- two legitimate flows impossible at voucher level:
--   * paying a contractor the accrued outsourced-operation cost (Cr 2100 at
--     receipt in 20261212191000) WITHOUT also creating a purchase invoice
--     for the same service (which would double-count WIP/AP -- the new
--     duplicate-service guard in 20261213140000 blocks that purchase path);
--   * an advance / overpayment to a supplier (or advance from a customer).
-- Party settlement mode is now explicit and controlled:
--   * create_cash_document_draft_impl accepts an EMPTY allocations array
--     (party-only draft: settlement/advance, no invoice);
--   * validate_cash_document_allocations_with_gl_impl accepts party-only
--     receipt/payment vouchers when the party kind matches the voucher type;
--   * update_cash_document_draft_match_multi can set/clear party-only drafts;
--   * post_cash_document_impl stamps party_id on the control line (1200/2100)
--     so the settlement is attributable per partner in journal_lines.
-- Invoice-allocated and GL-account modes are unchanged.

create or replace function private.create_cash_document_draft_impl(p_organization_id uuid, p_branch_id uuid, p_document_type text, p_document_number text, p_document_date date, p_party_id uuid, p_payment_method text, p_cash_box_id uuid, p_bank_account_id uuid, p_currency_code text, p_exchange_rate numeric, p_amount numeric, p_reference_number text, p_notes text, p_allocations jsonb)
 returns uuid
 language plpgsql
 security definer
 set search_path = ''
as $function$
declare v_party public.parties%rowtype;v_id uuid;v_account_currency text;v_allocation jsonb;v_invoice public.documents%rowtype;
 v_invoice_total numeric;v_paid numeric;v_allocated numeric:=0;v_expected_type text;v_party_settlement boolean:=false;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('treasury.manage',p_branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if not exists(select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
 if p_document_type not in ('receipt','payment') or nullif(trim(p_document_number),'') is null or p_document_date is null
  or p_amount<=0 or p_exchange_rate<=0 or length(trim(coalesce(p_currency_code,'')))<>3
  or p_payment_method not in ('cash','bank','check','wallet') then raise exception 'Voucher header is invalid' using errcode='22023'; end if;
 select * into v_party from public.parties where id=p_party_id and organization_id=p_organization_id and is_active
  and ( (p_document_type='receipt' and party_kind in ('customer','both')) or (p_document_type='payment' and party_kind in ('supplier','both','subcontractor')) );
 if not found then raise exception 'Party is not valid for this voucher type' using errcode='22023'; end if;
 if p_payment_method='cash' then
  if p_cash_box_id is null or p_bank_account_id is not null then raise exception 'Select one cash box for cash vouchers' using errcode='22023'; end if;
  select currency_code into v_account_currency from public.cash_boxes where id=p_cash_box_id and branch_id=p_branch_id and is_active;
 else
  if p_bank_account_id is null or p_cash_box_id is not null then raise exception 'Select one bank account for bank/check/wallet vouchers' using errcode='22023'; end if;
  select currency_code into v_account_currency from public.bank_accounts where id=p_bank_account_id and branch_id=p_branch_id and is_active;
 end if;
 if v_account_currency is null or v_account_currency<>upper(p_currency_code) then raise exception 'Account currency must match voucher currency' using errcode='22023'; end if;
 if jsonb_typeof(coalesce(p_allocations,'[]'::jsonb))<>'array' then
  raise exception 'Allocations must be an array' using errcode='22023'; end if;
 -- ACC-H12/Q6: empty allocations = party settlement / advance (no invoice).
 v_party_settlement:=jsonb_array_length(coalesce(p_allocations,'[]'::jsonb))=0;
 if exists (
  select 1 from jsonb_array_elements(coalesce(p_allocations,'[]'::jsonb)) as item(value)
  group by value->>'invoice_document_id' having count(*)>1
 ) then raise exception 'Duplicate invoice allocations are not allowed' using errcode='22023'; end if;
 v_expected_type:=case when p_document_type='receipt' then 'sales_invoice' else 'purchase_invoice' end;
 for v_allocation in select value from jsonb_array_elements(p_allocations) loop
  if coalesce((v_allocation->>'allocated_amount')::numeric,0)<=0 then raise exception 'Invoice allocation must be greater than zero' using errcode='22023'; end if;
  select * into v_invoice from public.documents d where d.id=(v_allocation->>'invoice_document_id')::uuid
   and d.organization_id=p_organization_id and d.branch_id=p_branch_id and d.party_id=p_party_id
   and d.document_type=v_expected_type and d.status='posted' and d.currency_code=upper(p_currency_code) for update;
  if not found then raise exception 'Invoice is not posted, does not belong to this party, or uses another currency' using errcode='22023'; end if;
  if p_document_type='receipt' and not exists(select 1 from public.sales_invoices si where si.document_id=v_invoice.id and si.journal_id is not null)
   then raise exception 'Sales invoice has no posted accounting journal' using errcode='22023'; end if;
  if p_document_type='payment' and not exists(select 1 from public.purchase_invoices pi where pi.document_id=v_invoice.id and pi.journal_id is not null)
   then raise exception 'Purchase invoice has no posted accounting journal' using errcode='22023'; end if;
  select coalesce(sum(dl.line_total),0) into v_invoice_total from public.document_lines dl where dl.document_id=v_invoice.id;
  select coalesce(sum(a.allocated_amount),0) into v_paid
   from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
   where a.invoice_document_id=v_invoice.id and cd.status <> 'cancelled';
  v_allocated:=v_allocated+(v_allocation->>'allocated_amount')::numeric;
  if (v_allocation->>'allocated_amount')::numeric>v_invoice_total-v_paid+0.005 then
   raise exception 'Allocation exceeds the outstanding invoice balance' using errcode='23514'; end if;
 end loop;
 if not v_party_settlement and round(v_allocated,2)<>round(p_amount,2) then raise exception 'Voucher amount must equal total invoice allocations' using errcode='23514'; end if;
 insert into public.cash_documents(organization_id,branch_id,document_type,document_number,document_date,party_id,payment_method,
  cash_box_id,bank_account_id,currency_code,exchange_rate,amount,reference_number,notes,status,created_by)
 values(p_organization_id,p_branch_id,p_document_type,upper(trim(p_document_number)),p_document_date,p_party_id,p_payment_method,
  p_cash_box_id,p_bank_account_id,upper(p_currency_code),p_exchange_rate,p_amount,nullif(trim(p_reference_number),''),nullif(trim(p_notes),''),'draft',auth.uid())
 returning id into v_id;
 for v_allocation in select value from jsonb_array_elements(p_allocations) loop
  insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
  values(v_id,(v_allocation->>'invoice_document_id')::uuid,(v_allocation->>'allocated_amount')::numeric);
 end loop;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,p_branch_id,auth.uid(),'treasury.voucher.created','cash_documents',v_id,
  jsonb_build_object('document_type',p_document_type,'amount',p_amount,'currency',upper(p_currency_code),'allocations',p_allocations,'party_settlement',v_party_settlement));
 return v_id;
end;$function$;

-- Body copied from 20261208072523 with the party-settlement acceptance added.
create or replace function private.validate_cash_document_allocations_with_gl_impl(p_cash_document_id uuid) returns void language plpgsql security definer set search_path=''
as $$
declare v_doc public.cash_documents%rowtype;v_sum numeric:=0;v_row record;
begin
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Cash voucher not found'; end if;
 if exists(select 1 from public.cash_document_account_allocations where cash_document_id=v_doc.id) then
  if v_doc.document_type not in ('receipt','payment') then raise exception 'General ledger allocation is only valid for receipts and payments'; end if;
  if v_doc.party_id is not null or exists(select 1 from public.cash_document_allocations where cash_document_id=v_doc.id) then raise exception 'Choose either a party/invoice match or a general ledger account match, not both'; end if;
  for v_row in select a.allocated_amount from public.cash_document_account_allocations a join public.chart_of_accounts ca on ca.id=a.account_id where a.cash_document_id=v_doc.id and ca.organization_id=v_doc.organization_id and ca.is_active and ca.allow_posting and ca.account_code not in ('1100','1110','1200','2100') for update of a loop
   if v_row.allocated_amount<=0 then raise exception 'General ledger allocation must be positive'; end if;v_sum:=v_sum+v_row.allocated_amount;
  end loop;
  if round(v_sum,2)<>round(v_doc.amount,2) or v_sum<=0 then raise exception 'General ledger allocations must equal voucher amount'; end if;
  return;
 end if;
 -- ACC-H12/Q5/Q6: party-only settlement or advance (no invoice allocations).
 -- Posting settles the 1200/2100 control account WITH party attribution, so
 -- e.g. paying a contractor's accrued outsourced cost needs no purchase
-- invoice, and overpaying a supplier builds a debit balance on 2100.
 if v_doc.party_id is not null and v_doc.document_type in ('receipt','payment')
    and not exists(select 1 from public.cash_document_allocations where cash_document_id=v_doc.id) then
  if v_doc.amount<=0 then raise exception 'Voucher amount must be positive'; end if;
  if not exists(select 1 from public.parties pt where pt.id=v_doc.party_id
    and pt.organization_id=v_doc.organization_id and pt.is_active
    and case when v_doc.document_type='receipt' then pt.party_kind in ('customer','both')
             else pt.party_kind in ('supplier','both','subcontractor') end) then
   raise exception 'Selected party does not match the voucher type';
  end if;
  return;
 end if;
 perform private.validate_cash_document_allocations_impl(v_doc.id);
end; $$;
revoke all on function private.validate_cash_document_allocations_with_gl_impl(uuid) from public;
grant execute on function private.validate_cash_document_allocations_with_gl_impl(uuid) to authenticated;

-- Body copied from 20261208073611 with party-only (empty invoice allocations)
-- accepted in the party branch.
create or replace function private.update_cash_document_draft_match_multi(
 p_cash_document_id uuid,p_party_id uuid,p_invoice_allocations jsonb,p_account_allocations jsonb
) returns void language plpgsql security definer set search_path=''
as $$
declare
 v_doc public.cash_documents%rowtype;v_party public.parties%rowtype;v_invoice public.documents%rowtype;v_account public.chart_of_accounts%rowtype;
 v_expected_invoice_type text;v_item jsonb;v_invoice_id uuid;v_account_id uuid;v_amount numeric;v_sum numeric:=0;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Voucher not found'; end if;
 if v_doc.status<>'draft' then raise exception 'Only draft vouchers can be matched'; end if;
 if v_doc.document_type not in ('receipt','payment') then raise exception 'Only receipts and payments support this matching workflow'; end if;
 if not private.has_permission('treasury.manage',v_doc.branch_id) then raise exception 'Treasury management permission required'; end if;
 if jsonb_typeof(coalesce(p_invoice_allocations,'[]'::jsonb))<>'array' or jsonb_typeof(coalesce(p_account_allocations,'[]'::jsonb))<>'array' then raise exception 'Matching rows must be arrays'; end if;

 if jsonb_array_length(coalesce(p_account_allocations,'[]'::jsonb))>0 then
  if p_party_id is not null or jsonb_array_length(coalesce(p_invoice_allocations,'[]'::jsonb))>0 then raise exception 'Choose invoice allocations or general ledger allocations, not both'; end if;
  if exists(select 1 from jsonb_array_elements(p_account_allocations) x group by x->>'account_id' having count(*)>1) then raise exception 'The same account cannot be repeated in voucher allocations'; end if;
  for v_item in select value from jsonb_array_elements(p_account_allocations)
  loop
   v_account_id:=nullif(v_item->>'account_id','')::uuid;
   v_amount:=nullif(v_item->>'allocated_amount','')::numeric;
   if v_account_id is null or v_amount is null or v_amount<=0 then raise exception 'Choose an account and enter a positive allocation amount'; end if;
   select * into v_account from public.chart_of_accounts where id=v_account_id and organization_id=v_doc.organization_id and is_active and allow_posting and account_code not in ('1100','1110','1200','2100');
   if not found then raise exception 'Select an active posting account other than cash, bank, receivables or payables'; end if;
   v_sum:=v_sum+v_amount;
  end loop;
  if round(v_sum,2)<>round(v_doc.amount,2) then raise exception 'General ledger allocations must equal voucher amount'; end if;
  update public.cash_documents set party_id=null where id=v_doc.id;
  delete from public.cash_document_allocations where cash_document_id=v_doc.id;
  delete from public.cash_document_account_allocations where cash_document_id=v_doc.id;
  for v_item in select value from jsonb_array_elements(p_account_allocations)
  loop
   insert into public.cash_document_account_allocations(cash_document_id,account_id,allocated_amount,memo)
   values(v_doc.id,(v_item->>'account_id')::uuid,(v_item->>'allocated_amount')::numeric,nullif(btrim(v_item->>'memo'),''));
  end loop;
  perform private.validate_cash_document_allocations_with_gl_impl(v_doc.id);
 else
  if p_party_id is null then raise exception 'Select a party or use general ledger accounts'; end if;
  select * into v_party from public.parties where id=p_party_id and organization_id=v_doc.organization_id and is_active
   and case when v_doc.document_type='receipt' then party_kind in ('customer','both') else party_kind in ('supplier','both','subcontractor') end;
  if not found then raise exception 'Selected party does not match the voucher type'; end if;
  v_expected_invoice_type:=case when v_doc.document_type='receipt' then 'sales_invoice' else 'purchase_invoice' end;
  if jsonb_array_length(coalesce(p_invoice_allocations,'[]'::jsonb))=0 then
   -- ACC-H12/Q6: party-only settlement / advance without an invoice.
   update public.cash_documents set party_id=p_party_id where id=v_doc.id;
   delete from public.cash_document_account_allocations where cash_document_id=v_doc.id;
   delete from public.cash_document_allocations where cash_document_id=v_doc.id;
   perform private.validate_cash_document_allocations_with_gl_impl(v_doc.id);
  else
   if exists(select 1 from jsonb_array_elements(p_invoice_allocations) x group by x->>'invoice_document_id' having count(*)>1) then raise exception 'The same invoice cannot be repeated in voucher allocations'; end if;
   for v_item in select value from jsonb_array_elements(p_invoice_allocations)
   loop
    v_invoice_id:=nullif(v_item->>'invoice_document_id','')::uuid;
    v_amount:=nullif(v_item->>'allocated_amount','')::numeric;
    if v_invoice_id is null or v_amount is null or v_amount<=0 then raise exception 'Choose an invoice and enter a positive allocation amount'; end if;
    select * into v_invoice from public.documents d where d.id=v_invoice_id and d.organization_id=v_doc.organization_id and d.branch_id=v_doc.branch_id and d.party_id=p_party_id and d.document_type=v_expected_invoice_type and d.status='posted' and d.currency_code=v_doc.currency_code for update;
    if not found then raise exception 'Each invoice must be posted and belong to the selected party and currency'; end if;
    if abs(v_invoice.exchange_rate-v_doc.exchange_rate)>0.000001 then raise exception 'Invoice and voucher exchange rates differ'; end if;
    if v_expected_invoice_type='sales_invoice' and not exists(select 1 from public.sales_invoices si where si.document_id=v_invoice.id and si.journal_id is not null) then raise exception 'Sales invoice has no posted accounting journal'; end if;
    if v_expected_invoice_type='purchase_invoice' and not exists(select 1 from public.purchase_invoices pi where pi.document_id=v_invoice.id and pi.journal_id is not null) then raise exception 'Purchase invoice has no posted accounting journal'; end if;
    v_sum:=v_sum+v_amount;
   end loop;
   if round(v_sum,2)<>round(v_doc.amount,2) then raise exception 'Invoice allocations must equal voucher amount'; end if;
   update public.cash_documents set party_id=p_party_id where id=v_doc.id;
   delete from public.cash_document_account_allocations where cash_document_id=v_doc.id;
   delete from public.cash_document_allocations where cash_document_id=v_doc.id;
   for v_item in select value from jsonb_array_elements(p_invoice_allocations)
   loop
    insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
    values(v_doc.id,(v_item->>'invoice_document_id')::uuid,(v_item->>'allocated_amount')::numeric);
   end loop;
   perform private.validate_cash_document_allocations_impl(v_doc.id);
  end if;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.matched','cash_documents',v_doc.id,
  jsonb_build_object('party_id',p_party_id,'invoice_allocations',coalesce(p_invoice_allocations,'[]'::jsonb),'account_allocations',coalesce(p_account_allocations,'[]'::jsonb)));
end; $$;
revoke all on function private.update_cash_document_draft_match_multi(uuid,uuid,jsonb,jsonb) from public;
grant execute on function private.update_cash_document_draft_match_multi(uuid,uuid,jsonb,jsonb) to authenticated;

-- Body copied from 20261208072523 with party_id stamped on the control line
-- (1200/2100) whenever the voucher has a party, so contractor/supplier
-- settlements and advances are attributable in journal_lines.party_id.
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
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Cash voucher not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',v_doc.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if not private.has_permission('accounting.journal.create',v_doc.branch_id) or not private.has_permission('accounting.journal.post',v_doc.branch_id) then
  raise exception 'Accounting journal create and post permissions are required' using errcode='42501'; end if;
 if v_doc.status<>'approved' then raise exception 'Only approved cash vouchers can be posted' using errcode='22023'; end if;
 select count(*) into v_account_count from public.cash_document_account_allocations where cash_document_id=v_doc.id;
 if v_account_count=0 then
  v_account_code:=case when v_doc.document_type in ('receipt','customer_refund') then '1200' else '2100' end;
  select id into v_control_account from public.chart_of_accounts where organization_id=v_doc.organization_id and account_code=v_account_code and is_active and allow_posting;
  if v_control_account is null then raise exception 'Control account % is not configured',v_account_code using errcode='22023'; end if;
 elsif v_doc.document_type not in ('receipt','payment') then
  raise exception 'General ledger allocations are supported only for receipts and payments' using errcode='22023';
 end if;
 select count(*) into v_tender_count from public.cash_document_tenders where cash_document_id=v_doc.id;
 if v_tender_count>0 then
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
 else
  if v_doc.payment_method='cash' then
   select gl_account_id into v_gl_account from public.cash_boxes where id=v_doc.cash_box_id and branch_id=v_doc.branch_id and is_active;
  else
   select gl_account_id into v_gl_account from public.bank_accounts where id=v_doc.bank_account_id and branch_id=v_doc.branch_id and is_active;
  end if;
  if v_gl_account is null then raise exception 'Cash/bank GL account is not configured' using errcode='22023'; end if;
  v_base_amount:=round(v_doc.amount*v_doc.exchange_rate,2);
  v_lines:=jsonb_build_array(jsonb_build_object(
   'account_id',v_gl_account,
   'debit',case when v_doc.document_type in ('receipt','supplier_refund') then v_base_amount else 0 end,
   'credit',case when v_doc.document_type in ('payment','customer_refund') then v_base_amount else 0 end,
   'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,'description',v_doc.document_number
  ));
 end if;
 if v_account_count>0 then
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
   'debit',case when v_doc.document_type in ('payment','supplier_refund') then v_base_amount else 0 end,
   'credit',case when v_doc.document_type in ('receipt','customer_refund') then v_base_amount else 0 end,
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
 update public.cash_documents set status='posted',journal_id=v_journal,posted_at=now() where id=v_doc.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.posted','cash_documents',v_doc.id,
  jsonb_build_object('status','approved'),jsonb_build_object('status','posted','journal_id',v_journal,'base_amount',v_base_amount));
 return v_journal;
end;$function$;
