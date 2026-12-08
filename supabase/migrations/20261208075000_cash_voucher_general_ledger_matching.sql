create table if not exists public.cash_document_account_allocations (
 id uuid primary key default gen_random_uuid(),
 cash_document_id uuid not null references public.cash_documents(id) on delete cascade,
 account_id uuid not null references public.chart_of_accounts(id),
 allocated_amount numeric(18,4) not null check (allocated_amount>0),
 memo text,
 created_at timestamptz not null default now(),
 unique(cash_document_id,account_id)
);
create index if not exists cash_document_account_allocations_document_idx on public.cash_document_account_allocations(cash_document_id);
alter table public.cash_document_account_allocations enable row level security;
drop policy if exists cash_document_account_allocations_select on public.cash_document_account_allocations;
create policy cash_document_account_allocations_select on public.cash_document_account_allocations for select to authenticated
using (exists(select 1 from public.cash_documents c where c.id=cash_document_id and private.has_any_permission(array['treasury.view','treasury.manage','reports.view'],c.branch_id)));
grant select on public.cash_document_account_allocations to authenticated;


create or replace function private.validate_cash_document_allocations_with_gl_impl(p_cash_document_id uuid)
returns void language plpgsql security definer set search_path=''
as $$
declare v_doc public.cash_documents%rowtype;v_sum numeric:=0;v_row record;
begin
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Cash voucher not found'; end if;
 if exists(select 1 from public.cash_document_account_allocations where cash_document_id=v_doc.id) then
  if v_doc.document_type not in ('receipt','payment') then raise exception 'General ledger allocation is only valid for receipts and payments'; end if;
  if v_doc.party_id is not null or exists(select 1 from public.cash_document_allocations where cash_document_id=v_doc.id) then raise exception 'Choose either a party/invoice match or a general ledger account match, not both'; end if;
  for v_row in
   select a.allocated_amount,ca.account_code
   from public.cash_document_account_allocations a
   join public.chart_of_accounts ca on ca.id=a.account_id
   where a.cash_document_id=v_doc.id
     and ca.organization_id=v_doc.organization_id and ca.is_active and ca.allow_posting
     and ca.account_code not in ('1100','1110','1200','2100')
   for update of a
  loop
   if v_row.allocated_amount<=0 then raise exception 'General ledger allocation must be positive'; end if;
   v_sum:=v_sum+v_row.allocated_amount;
  end loop;
  if round(v_sum,2)<>round(v_doc.amount,2) or v_sum<=0 then raise exception 'General ledger allocations must equal voucher amount'; end if;
  return;
 end if;
 perform private.validate_cash_document_allocations_impl(v_doc.id);
end; $$;
revoke all on function private.validate_cash_document_allocations_with_gl_impl(uuid) from public;
grant execute on function private.validate_cash_document_allocations_with_gl_impl(uuid) to authenticated;

create or replace function private.update_cash_document_draft_match(
 p_cash_document_id uuid,p_party_id uuid,p_invoice_document_id uuid,p_allocated_amount numeric,
 p_account_id uuid,p_account_allocated_amount numeric,p_memo text
) returns void language plpgsql security definer set search_path=''
as $$
declare v_doc public.cash_documents%rowtype;v_party public.parties%rowtype;v_invoice public.documents%rowtype;v_expected_invoice_type text;v_invoice_total numeric;v_reserved numeric;v_account public.chart_of_accounts%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Voucher not found'; end if;
 if v_doc.status<>'draft' then raise exception 'Only draft vouchers can be matched'; end if;
 if not private.has_permission('treasury.manage',v_doc.branch_id) then raise exception 'Treasury management permission required'; end if;

 if p_account_id is not null then
  if v_doc.document_type not in ('receipt','payment') then raise exception 'General ledger matching is supported for receipts and payments only'; end if;
  if p_party_id is not null or p_invoice_document_id is not null or coalesce(p_allocated_amount,0)<>0 then raise exception 'Choose either a party/invoice or a general ledger account'; end if;
  if p_account_allocated_amount is null or round(p_account_allocated_amount,2)<>round(v_doc.amount,2) then raise exception 'General ledger allocation must equal voucher amount'; end if;
  select * into v_account from public.chart_of_accounts where id=p_account_id and organization_id=v_doc.organization_id and is_active and allow_posting and account_code not in ('1100','1110','1200','2100');
  if not found then raise exception 'Select an active posting account other than cash, bank, receivables or payables'; end if;
  update public.cash_documents set party_id=null where id=v_doc.id;
  delete from public.cash_document_allocations where cash_document_id=v_doc.id;
  delete from public.cash_document_account_allocations where cash_document_id=v_doc.id;
  insert into public.cash_document_account_allocations(cash_document_id,account_id,allocated_amount,memo)
  values(v_doc.id,p_account_id,p_account_allocated_amount,nullif(btrim(p_memo),''));
 else
  if p_party_id is null then raise exception 'Select a party or a general ledger account'; end if;
  if coalesce(p_account_allocated_amount,0)<>0 then raise exception 'General ledger allocation amount must be zero when matching a party'; end if;
  select * into v_party from public.parties where id=p_party_id and organization_id=v_doc.organization_id and is_active
   and case when v_doc.document_type in ('receipt','customer_refund') then party_kind in ('customer','both') else party_kind in ('supplier','both','subcontractor') end;
  if not found then raise exception 'Selected party does not match the voucher type'; end if;
  v_expected_invoice_type:=case when v_doc.document_type in ('receipt','customer_refund') then 'sales_invoice' else 'purchase_invoice' end;
  if p_invoice_document_id is null then
   if coalesce(p_allocated_amount,0)<>0 then raise exception 'Choose an invoice before entering an allocation amount'; end if;
  else
   if p_allocated_amount is null or p_allocated_amount<=0 or p_allocated_amount>v_doc.amount then raise exception 'Invoice allocation must be positive and cannot exceed voucher amount'; end if;
   select * into v_invoice from public.documents d where d.id=p_invoice_document_id and d.organization_id=v_doc.organization_id and d.branch_id=v_doc.branch_id and d.party_id=p_party_id and d.document_type=v_expected_invoice_type and d.status='posted' and d.currency_code=v_doc.currency_code for update;
   if not found then raise exception 'Invoice must be posted and belong to the selected party and currency'; end if;
   if v_expected_invoice_type='sales_invoice' and not exists(select 1 from public.sales_invoices si where si.document_id=v_invoice.id and si.journal_id is not null) then raise exception 'Sales invoice has no posted accounting journal'; end if;
   if v_expected_invoice_type='purchase_invoice' and not exists(select 1 from public.purchase_invoices pi where pi.document_id=v_invoice.id and pi.journal_id is not null) then raise exception 'Purchase invoice has no posted accounting journal'; end if;
   select coalesce(sum(dl.line_total),0) into v_invoice_total from public.document_lines dl where dl.document_id=v_invoice.id;
   select coalesce(sum(a.allocated_amount),0) into v_reserved from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id where a.invoice_document_id=v_invoice.id and cd.status<>'cancelled' and a.cash_document_id<>v_doc.id;
   if p_allocated_amount>v_invoice_total-v_reserved+0.005 then raise exception 'Allocation exceeds the remaining invoice balance'; end if;
  end if;
  update public.cash_documents set party_id=p_party_id where id=v_doc.id;
  delete from public.cash_document_account_allocations where cash_document_id=v_doc.id;
  delete from public.cash_document_allocations where cash_document_id=v_doc.id;
  if p_invoice_document_id is not null then insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount) values(v_doc.id,p_invoice_document_id,p_allocated_amount); end if;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.matched','cash_documents',v_doc.id,
  jsonb_build_object('party_id',p_party_id,'invoice_document_id',p_invoice_document_id,'allocated_amount',coalesce(p_allocated_amount,0),'account_id',p_account_id,'account_allocated_amount',coalesce(p_account_allocated_amount,0),'memo',p_memo));
end; $$;
revoke all on function private.update_cash_document_draft_match(uuid,uuid,uuid,numeric,uuid,numeric,text) from public;
grant execute on function private.update_cash_document_draft_match(uuid,uuid,uuid,numeric,uuid,numeric,text) to authenticated;

create or replace function public.update_cash_document_draft_match(
 p_cash_document_id uuid,p_party_id uuid,p_invoice_document_id uuid,p_allocated_amount numeric,
 p_account_id uuid,p_account_allocated_amount numeric,p_memo text
) returns void language sql security invoker set search_path=''
as $$ select private.update_cash_document_draft_match($1,$2,$3,$4,$5,$6,$7); $$;
revoke all on function public.update_cash_document_draft_match(uuid,uuid,uuid,numeric,uuid,numeric,text) from public,anon;
grant execute on function public.update_cash_document_draft_match(uuid,uuid,uuid,numeric,uuid,numeric,text) to authenticated;

CREATE OR REPLACE FUNCTION private.approve_cash_document_impl(p_cash_document_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_doc public.cash_documents%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Cash voucher not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',v_doc.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if v_doc.status<>'draft' then raise exception 'Only draft vouchers can be approved' using errcode='22023'; end if;
 perform private.validate_cash_document_allocations_with_gl_impl(v_doc.id);
 update public.cash_documents set status='approved',approved_by=auth.uid(),approved_at=now() where id=v_doc.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.approved','cash_documents',v_doc.id,jsonb_build_object('status','draft'),jsonb_build_object('status','approved'));
end;$function$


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
  for v_account in
   select a.account_id,a.allocated_amount,a.memo
   from public.cash_document_account_allocations a
   where a.cash_document_id=v_doc.id order by a.created_at,a.id
   for update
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
   'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,'description',v_doc.document_number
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
end;$function$
