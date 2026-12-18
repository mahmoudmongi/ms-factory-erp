-- Link a payment voucher to one production order or one subcontract job so
-- the paid amount is capitalized as a cost on that order.
-- One order per voucher: each voucher stores a single nullable FK and the
-- voucher posting is the single journal that both credits the treasury
-- source(s) and debits the order's cost accounts (WIP / on-hand inventory /
-- late-cost variance / waste), inserting the matching cost ledger row
-- without letting the cost trigger post a second journal.
-- Also keeps cost-linked vouchers out of the posted-voucher editor, and
-- clears any existing order link whenever the user switches a draft voucher
-- to party/invoice or general-ledger allocation matching.

alter table public.cash_documents
  add column if not exists production_order_id uuid references public.production_orders(id),
  add column if not exists subcontract_job_id uuid references public.subcontract_jobs(id);

alter table public.cash_documents drop constraint if exists cash_documents_cost_order_single_target;
alter table public.cash_documents add constraint cash_documents_cost_order_single_target
  check (production_order_id is null or subcontract_job_id is null);

alter table public.cash_documents drop constraint if exists cash_documents_cost_order_payment_only;
alter table public.cash_documents add constraint cash_documents_cost_order_payment_only
  check ((production_order_id is null and subcontract_job_id is null) or document_type = 'payment');

create index if not exists cash_documents_production_order_idx
  on public.cash_documents(production_order_id) where production_order_id is not null;
create index if not exists cash_documents_subcontract_job_idx
  on public.cash_documents(subcontract_job_id) where subcontract_job_id is not null;

create or replace view public.cash_voucher_register
with (security_barrier=true, security_invoker=true) as
select
 cd.id,cd.organization_id,cd.branch_id,cd.document_type,cd.document_number,cd.document_date,
 cd.party_id,p.party_code,p.name_ar as party_name_ar,p.name_en as party_name_en,
 cd.payment_method,cd.cash_box_id,cd.bank_account_id,cd.wallet_account_id,
 cd.currency_code,cd.exchange_rate,cd.amount,cd.reference_number,cd.notes,cd.status,
 cd.journal_id,cd.posted_at,
 concat_ws(' ',cd.document_number,cd.reference_number,cd.notes,cd.currency_code,p.party_code,p.name_ar,p.name_en,po.order_number,sj.job_number) as search_text,
 cd.production_order_id,cd.subcontract_job_id,
 po.order_number as production_order_number,sj.job_number as subcontract_job_number
from public.cash_documents cd
left join public.parties p on p.id=cd.party_id
left join public.production_orders po on po.id=cd.production_order_id
left join public.subcontract_jobs sj on sj.id=cd.subcontract_job_id
where private.has_any_permission(array['treasury.view','treasury.manage','reports.view'],cd.branch_id);

-- Cost-entry triggers skip their own Dr 1310 / Cr 2210 journal when the cost
-- row is inserted by cash-voucher posting (the voucher journal already carries
-- the cost debit and the treasury credit). The transaction-local GUC plus the
-- existence of a cash voucher pointing at the journal prevents direct inserts
-- from bypassing cost journal creation.
create or replace function private.post_production_cost_journal()
returns trigger
language plpgsql
security definer
set search_path=public,private,pg_temp
as $$
declare
  v_order public.production_orders%rowtype;
  v_rework public.production_rework_orders%rowtype;
  v_journal uuid;
  v_amount numeric;
  v_voucher_journal uuid := nullif(current_setting('erp.voucher_cost_journal', true),'')::uuid;
begin
  select * into v_order from public.production_orders where id=new.production_order_id;
  if not found then raise exception 'Production order for cost entry is missing'; end if;
  v_amount:=round(new.amount*new.exchange_rate,4);

  if new.journal_id is not null
     and v_voucher_journal is not null
     and new.journal_id=v_voucher_journal
     and exists(
       select 1 from public.cash_documents cd
       where cd.journal_id=new.journal_id and cd.document_type='payment'
     ) then
    insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
    values(v_order.organization_id,v_order.branch_id,auth.uid(),'production.cost_journal_posted','production_cost_entries',new.id,
      jsonb_build_object('journal_id',new.journal_id,'amount',v_amount,'production_rework_order_id',null,'cash_voucher_posted',true));
    return new;
  end if;

  if new.production_rework_order_id is not null then
    select * into v_rework from public.production_rework_orders where id=new.production_rework_order_id;
    if not found or v_rework.source_type<>'production_order' or v_rework.source_id<>v_order.id then
      raise exception 'Rework cost does not match its production order' using errcode='23514';
    end if;
    v_journal:=private.create_manufacturing_journal(v_order.organization_id,v_order.branch_id,new.cost_date,
      'Production rework cost / '||v_order.order_number||' / '||new.description,'1310','2210',v_amount,v_rework.id);
  else
    v_journal:=private.create_manufacturing_journal(v_order.organization_id,v_order.branch_id,new.cost_date,
      'Production cost / '||v_order.order_number||' / '||new.description,'1310','2210',v_amount);
  end if;

  new.journal_id:=v_journal;
  update public.production_cost_entries set journal_id=v_journal where id=new.id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_order.organization_id,v_order.branch_id,auth.uid(),'production.cost_journal_posted','production_cost_entries',new.id,
    jsonb_build_object('journal_id',v_journal,'amount',v_amount,'production_rework_order_id',new.production_rework_order_id));
  return new;
end;
$$;

create or replace function private.post_subcontract_cost_journal()
returns trigger
language plpgsql
security definer
set search_path=public,private,pg_temp
as $$
declare
  v_job public.subcontract_jobs%rowtype;
  v_rework public.production_rework_orders%rowtype;
  v_journal uuid;
  v_amount numeric;
  v_voucher_journal uuid := nullif(current_setting('erp.voucher_cost_journal', true),'')::uuid;
begin
  select * into v_job from public.subcontract_jobs where id=new.subcontract_job_id;
  if not found then raise exception 'Subcontract job for cost entry is missing'; end if;
  v_amount:=round(new.amount*new.exchange_rate,4);

  if new.journal_id is not null
     and v_voucher_journal is not null
     and new.journal_id=v_voucher_journal
     and exists(
       select 1 from public.cash_documents cd
       where cd.journal_id=new.journal_id and cd.document_type='payment'
     ) then
    insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
    values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract.cost_journal_posted','subcontract_job_costs',new.id,
      jsonb_build_object('journal_id',new.journal_id,'amount',v_amount,'production_rework_order_id',null,'cash_voucher_posted',true));
    return new;
  end if;

  if new.production_rework_order_id is not null then
    select * into v_rework from public.production_rework_orders where id=new.production_rework_order_id;
    if not found or v_rework.source_type<>'subcontract_job' or v_rework.source_id<>v_job.id then
      raise exception 'Rework cost does not match its subcontract job' using errcode='23514';
    end if;
    v_journal:=private.create_manufacturing_journal(v_job.organization_id,v_job.branch_id,new.cost_date,
      'Subcontract rework cost / '||v_job.job_number||' / '||new.description,'1310','2210',v_amount,v_rework.id);
  else
    v_journal:=private.create_manufacturing_journal(v_job.organization_id,v_job.branch_id,new.cost_date,
      'Subcontract cost / '||v_job.job_number||' / '||new.description,'1310','2210',v_amount);
  end if;

  new.journal_id:=v_journal;
  update public.subcontract_job_costs set journal_id=v_journal where id=new.id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract.cost_journal_posted','subcontract_job_costs',new.id,
    jsonb_build_object('journal_id',v_journal,'amount',v_amount,'production_rework_order_id',new.production_rework_order_id));
  return new;
end;
$$;

create or replace function private.set_cash_document_cost_order_impl(
  p_cash_document_id uuid,
  p_production_order_id uuid,
  p_subcontract_job_id uuid
) returns void
language plpgsql
security definer
set search_path=''
as $$
declare
  v_doc public.cash_documents%rowtype;
  v_order public.production_orders%rowtype;
  v_job public.subcontract_jobs%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
  if not found then raise exception 'Cash voucher not found' using errcode='P0002'; end if;
  if not private.has_permission('treasury.manage',v_doc.branch_id) then
    raise exception 'Treasury management permission required' using errcode='42501';
  end if;
  if v_doc.document_type<>'payment' then
    raise exception 'Only payment vouchers can be linked to a production order or subcontract job' using errcode='22023';
  end if;
  if v_doc.status not in ('draft','approved') then
    raise exception 'Only draft or approved vouchers can be linked to a cost order' using errcode='22023';
  end if;
  if p_production_order_id is not null and p_subcontract_job_id is not null then
    raise exception 'Choose one production order or subcontract job, not both' using errcode='22023';
  end if;

  if p_production_order_id is not null then
    select * into v_order from public.production_orders where id=p_production_order_id for update;
    if not found or v_order.organization_id<>v_doc.organization_id or v_order.branch_id<>v_doc.branch_id then
      raise exception 'Production order must belong to the voucher organization and branch' using errcode='22023';
    end if;
    if v_order.status not in ('in_progress','ready_to_receive','completed') then
      raise exception 'Production costs can only be charged to an order once materials are issued' using errcode='22023';
    end if;
    if coalesce(v_order.planned_quantity,0)<=0 then
      raise exception 'Production order planned quantity is invalid' using errcode='22023';
    end if;
    if not private.has_permission('production.manage',v_doc.branch_id) then
      raise exception 'Production management permission required' using errcode='42501';
    end if;
  elsif p_subcontract_job_id is not null then
    select * into v_job from public.subcontract_jobs where id=p_subcontract_job_id for update;
    if not found or v_job.organization_id<>v_doc.organization_id or v_job.branch_id<>v_doc.branch_id then
      raise exception 'Subcontract job must belong to the voucher organization and branch' using errcode='22023';
    end if;
    if v_job.status not in ('in_progress','ready_to_receive','completed') then
      raise exception 'Subcontract costs can only be charged to a job once materials are dispatched' using errcode='22023';
    end if;
    if coalesce(v_job.planned_quantity,0)<=0 then
      raise exception 'Subcontract job planned quantity is invalid' using errcode='22023';
    end if;
    if not private.has_permission('subcontracting.manage',v_doc.branch_id) then
      raise exception 'Subcontracting management permission required' using errcode='42501';
    end if;
  end if;

  if p_production_order_id is not null or p_subcontract_job_id is not null then
    if exists(select 1 from public.cash_document_allocations where cash_document_id=v_doc.id)
       or exists(select 1 from public.cash_document_account_allocations where cash_document_id=v_doc.id) then
      raise exception 'Choose either a cost order or voucher allocations, not both' using errcode='22023';
    end if;
  end if;

  update public.cash_documents
     set production_order_id=p_production_order_id,
         subcontract_job_id=p_subcontract_job_id,
         party_id=case when p_production_order_id is not null or p_subcontract_job_id is not null then null else party_id end
   where id=v_doc.id;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.cost_order_set','cash_documents',v_doc.id,
    jsonb_build_object('production_order_id',v_doc.production_order_id,'subcontract_job_id',v_doc.subcontract_job_id),
    jsonb_build_object('production_order_id',p_production_order_id,'subcontract_job_id',p_subcontract_job_id));
end;
$$;
revoke all on function private.set_cash_document_cost_order_impl(uuid,uuid,uuid) from public,anon;
grant execute on function private.set_cash_document_cost_order_impl(uuid,uuid,uuid) to authenticated;

create or replace function public.set_cash_document_cost_order(
  p_cash_document_id uuid,
  p_production_order_id uuid,
  p_subcontract_job_id uuid
) returns void
language sql
security invoker
set search_path=''
as $$ select private.set_cash_document_cost_order_impl($1,$2,$3); $$;
revoke all on function public.set_cash_document_cost_order(uuid,uuid,uuid) from public,anon;
grant execute on function public.set_cash_document_cost_order(uuid,uuid,uuid) to authenticated;

-- Expense/income voucher creation extended with an optional cost-order link.
-- The old signature is dropped so a 14-argument call resolves to this
-- function through the defaulted order parameters.
drop function if exists public.create_expense_voucher_draft(
  uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb
);

create or replace function public.create_expense_voucher_draft(
 p_organization_id uuid,
 p_branch_id uuid,
 p_document_type text,
 p_document_number text,
 p_document_date date,
 p_payment_method text,
 p_cash_box_id uuid,
 p_bank_account_id uuid,
 p_currency_code text,
 p_exchange_rate numeric,
 p_amount numeric,
 p_reference_number text,
 p_notes text,
 p_account_allocations jsonb,
 p_production_order_id uuid default null,
 p_subcontract_job_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
 v_id uuid;
 v_account_currency text;
 v_allocation jsonb;
 v_sum numeric := 0;
 v_account public.chart_of_accounts%rowtype;
 v_order public.production_orders%rowtype;
 v_job public.subcontract_jobs%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('treasury.manage', p_branch_id) then
  raise exception 'Treasury management permission required' using errcode='42501';
 end if;
 if not exists(select 1 from public.branches b where b.id = p_branch_id and b.organization_id = p_organization_id) then
  raise exception 'Branch does not belong to organization' using errcode='22023';
 end if;
 if p_document_type not in ('receipt','payment')
  or nullif(trim(p_document_number),'') is null
  or p_document_date is null
  or p_amount <= 0
  or p_exchange_rate <= 0
  or length(trim(coalesce(p_currency_code,''))) <> 3
  or p_payment_method not in ('cash','bank','check','wallet') then
  raise exception 'Voucher header is invalid' using errcode='22023';
 end if;

 if p_payment_method = 'cash' then
  if p_cash_box_id is null or p_bank_account_id is not null then
   raise exception 'Select one cash box for cash vouchers' using errcode='22023';
  end if;
  select currency_code into v_account_currency
   from public.cash_boxes where id = p_cash_box_id and branch_id = p_branch_id and is_active;
 else
  if p_bank_account_id is null or p_cash_box_id is not null then
   raise exception 'Select one bank account for bank/check/wallet vouchers' using errcode='22023';
  end if;
  select currency_code into v_account_currency
   from public.bank_accounts where id = p_bank_account_id and branch_id = p_branch_id and is_active;
 end if;
 if v_account_currency is null or v_account_currency <> upper(p_currency_code) then
  raise exception 'Account currency must match voucher currency' using errcode='22023';
 end if;

 if p_production_order_id is not null and p_subcontract_job_id is not null then
  raise exception 'Choose one production order or subcontract job, not both' using errcode='22023';
 end if;

 if p_production_order_id is not null or p_subcontract_job_id is not null then
  if p_document_type <> 'payment' then
   raise exception 'Only payment vouchers can be linked to a cost order' using errcode='22023';
  end if;
  if jsonb_typeof(coalesce(p_account_allocations,'[]'::jsonb)) <> 'array' then
   raise exception 'Account allocations must be an array' using errcode='22023';
  end if;
  if jsonb_array_length(coalesce(p_account_allocations,'[]'::jsonb)) > 0 then
   raise exception 'Choose either a cost order or account allocations, not both' using errcode='22023';
  end if;
  if p_production_order_id is not null then
   select * into v_order from public.production_orders where id = p_production_order_id;
   if not found or v_order.organization_id <> p_organization_id or v_order.branch_id <> p_branch_id then
    raise exception 'Production order must belong to the voucher organization and branch' using errcode='22023';
   end if;
   if v_order.status not in ('in_progress','ready_to_receive','completed') then
    raise exception 'Production costs can only be charged to an order once materials are issued' using errcode='22023';
   end if;
   if coalesce(v_order.planned_quantity,0) <= 0 then
    raise exception 'Production order planned quantity is invalid' using errcode='22023';
   end if;
   if not private.has_permission('production.manage', p_branch_id) then
    raise exception 'Production management permission required' using errcode='42501';
   end if;
  else
   select * into v_job from public.subcontract_jobs where id = p_subcontract_job_id;
   if not found or v_job.organization_id <> p_organization_id or v_job.branch_id <> p_branch_id then
    raise exception 'Subcontract job must belong to the voucher organization and branch' using errcode='22023';
   end if;
   if v_job.status not in ('in_progress','ready_to_receive','completed') then
    raise exception 'Subcontract costs can only be charged to a job once materials are dispatched' using errcode='22023';
   end if;
   if coalesce(v_job.planned_quantity,0) <= 0 then
    raise exception 'Subcontract job planned quantity is invalid' using errcode='22023';
   end if;
   if not private.has_permission('subcontracting.manage', p_branch_id) then
    raise exception 'Subcontracting management permission required' using errcode='42501';
   end if;
  end if;
 else
  if jsonb_typeof(coalesce(p_account_allocations,'[]'::jsonb)) <> 'array' then
   raise exception 'Account allocations must be an array' using errcode='22023';
  end if;
  if jsonb_array_length(coalesce(p_account_allocations,'[]'::jsonb)) = 0 then
   raise exception 'Add at least one expense/income account' using errcode='22023';
  end if;
  if exists (
   select 1 from jsonb_array_elements(p_account_allocations) as item(value)
   group by item.value->>'account_id' having count(*) > 1
  ) then
   raise exception 'Duplicate account allocations are not allowed' using errcode='22023';
  end if;

  for v_allocation in select value from jsonb_array_elements(p_account_allocations) loop
   if coalesce((v_allocation->>'allocated_amount')::numeric, 0) <= 0 then
    raise exception 'Account allocation must be greater than zero' using errcode='22023';
   end if;
   select * into v_account
    from public.chart_of_accounts ca
    where ca.id = (v_allocation->>'account_id')::uuid
     and ca.organization_id = p_organization_id
     and ca.is_active
     and ca.allow_posting
     and ca.account_code not in ('1100','1110','1200','2100');
   if not found then
    raise exception 'Select an active posting account; cash, bank, receivable and payable control accounts are not allowed' using errcode='22023';
   end if;
   v_sum := v_sum + (v_allocation->>'allocated_amount')::numeric;
  end loop;
  if round(v_sum, 2) <> round(p_amount, 2) then
   raise exception 'Account allocations must equal voucher amount' using errcode='23514';
  end if;
 end if;

 insert into public.cash_documents(
  organization_id, branch_id, document_type, document_number, document_date, party_id,
  payment_method, cash_box_id, bank_account_id, currency_code, exchange_rate, amount,
  reference_number, notes, status, created_by, production_order_id, subcontract_job_id
 ) values (
  p_organization_id, p_branch_id, p_document_type, upper(trim(p_document_number)), p_document_date, null,
  p_payment_method, p_cash_box_id, p_bank_account_id, upper(p_currency_code), p_exchange_rate, p_amount,
  nullif(trim(p_reference_number),''), nullif(trim(p_notes),''), 'draft', auth.uid(),
  p_production_order_id, p_subcontract_job_id
 ) returning id into v_id;

 if p_production_order_id is null and p_subcontract_job_id is null then
  for v_allocation in select value from jsonb_array_elements(p_account_allocations) loop
   insert into public.cash_document_account_allocations(cash_document_id, account_id, allocated_amount, memo)
   values (
    v_id,
    (v_allocation->>'account_id')::uuid,
    (v_allocation->>'allocated_amount')::numeric,
    nullif(trim(v_allocation->>'memo'),'')
   );
  end loop;
 end if;

 insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data)
 values (
  p_organization_id, p_branch_id, auth.uid(), 'treasury.expense_voucher.created', 'cash_documents', v_id,
  jsonb_build_object('document_type', p_document_type, 'amount', p_amount, 'currency', upper(p_currency_code),
   'account_allocations', coalesce(p_account_allocations,'[]'::jsonb),
   'production_order_id', p_production_order_id, 'subcontract_job_id', p_subcontract_job_id)
 );
 return v_id;
end;
$function$;

revoke all on function public.create_expense_voucher_draft(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb,uuid,uuid) from public, anon;
grant execute on function public.create_expense_voucher_draft(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb,uuid,uuid) to authenticated;

-- Allocation validator: order-linked payment vouchers are valid as long as
-- they carry no invoice/GL allocations and point at an eligible order in the
-- voucher scope (with the relevant manufacturing permission).
create or replace function private.validate_cash_document_allocations_with_gl_impl(p_cash_document_id uuid) returns void language plpgsql security definer set search_path=''
as $$
declare v_doc public.cash_documents%rowtype;v_sum numeric:=0;v_row record;
 v_order public.production_orders%rowtype;v_job public.subcontract_jobs%rowtype;
begin
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Cash voucher not found'; end if;
 if v_doc.production_order_id is not null or v_doc.subcontract_job_id is not null then
  if v_doc.document_type<>'payment' then
   raise exception 'Only payment vouchers can be linked to a cost order' using errcode='22023';
  end if;
  if v_doc.production_order_id is not null and v_doc.subcontract_job_id is not null then
   raise exception 'Choose one production order or subcontract job, not both' using errcode='22023';
  end if;
  if v_doc.amount<=0 then raise exception 'Voucher amount must be positive' using errcode='22023'; end if;
  if exists(select 1 from public.cash_document_allocations where cash_document_id=v_doc.id)
     or exists(select 1 from public.cash_document_account_allocations where cash_document_id=v_doc.id) then
   raise exception 'Choose either a cost order or voucher allocations, not both' using errcode='22023';
  end if;
  if v_doc.production_order_id is not null then
   select * into v_order from public.production_orders
   where id=v_doc.production_order_id and organization_id=v_doc.organization_id and branch_id=v_doc.branch_id;
   if not found then raise exception 'Production order must belong to the voucher organization and branch' using errcode='22023'; end if;
   if v_order.status not in ('in_progress','ready_to_receive','completed') then
    raise exception 'Production costs can only be charged to an order once materials are issued' using errcode='22023';
   end if;
   if coalesce(v_order.planned_quantity,0)<=0 then raise exception 'Production order planned quantity is invalid' using errcode='22023'; end if;
   if not private.has_permission('production.manage',v_doc.branch_id) then
    raise exception 'Production management permission required' using errcode='42501';
   end if;
  else
   select * into v_job from public.subcontract_jobs
   where id=v_doc.subcontract_job_id and organization_id=v_doc.organization_id and branch_id=v_doc.branch_id;
   if not found then raise exception 'Subcontract job must belong to the voucher organization and branch' using errcode='22023'; end if;
   if v_job.status not in ('in_progress','ready_to_receive','completed') then
    raise exception 'Subcontract costs can only be charged to a job once materials are dispatched' using errcode='22023';
   end if;
   if coalesce(v_job.planned_quantity,0)<=0 then raise exception 'Subcontract job planned quantity is invalid' using errcode='22023'; end if;
   if not private.has_permission('subcontracting.manage',v_doc.branch_id) then
    raise exception 'Subcontracting management permission required' using errcode='42501';
   end if;
  end if;
  return;
 end if;
 if exists(select 1 from public.cash_document_account_allocations where cash_document_id=v_doc.id) then
  if v_doc.document_type not in ('receipt','payment') then raise exception 'General ledger allocation is only valid for receipts and payments'; end if;
  if v_doc.party_id is not null or exists(select 1 from public.cash_document_allocations where cash_document_id=v_doc.id) then raise exception 'Choose either a party/invoice match or a general ledger account match, not both'; end if;
  for v_row in select a.allocated_amount from public.cash_document_account_allocations a join public.chart_of_accounts ca on ca.id=a.account_id where a.cash_document_id=v_doc.id and ca.organization_id=v_doc.organization_id and ca.is_active and ca.allow_posting and ca.account_code not in ('1100','1110','1200','2100') for update of a loop
   if v_row.allocated_amount<=0 then raise exception 'General ledger allocation must be positive'; end if;v_sum:=v_sum+v_row.allocated_amount;
  end loop;
  if round(v_sum,2)<>round(v_doc.amount,2) or v_sum<=0 then raise exception 'General ledger allocations must equal voucher amount'; end if;
  return;
 end if;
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

-- Multi-match saver: switching a draft to party/invoice or GL allocations
-- clears any cost-order link so the three matching modes never mix.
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
  update public.cash_documents set party_id=null,production_order_id=null,subcontract_job_id=null where id=v_doc.id;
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
   update public.cash_documents set party_id=p_party_id,production_order_id=null,subcontract_job_id=null where id=v_doc.id;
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
   update public.cash_documents set party_id=p_party_id,production_order_id=null,subcontract_job_id=null where id=v_doc.id;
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

-- Legacy single-allocation saver kept consistent with the same clearing rule.
create or replace function private.update_cash_document_draft_match(p_cash_document_id uuid,p_party_id uuid,p_invoice_document_id uuid,p_allocated_amount numeric,p_account_id uuid,p_account_allocated_amount numeric,p_memo text) returns void language plpgsql security definer set search_path=''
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
  update public.cash_documents set party_id=null,production_order_id=null,subcontract_job_id=null where id=v_doc.id;
  delete from public.cash_document_allocations where cash_document_id=v_doc.id;
  delete from public.cash_document_account_allocations where cash_document_id=v_doc.id;
  insert into public.cash_document_account_allocations(cash_document_id,account_id,allocated_amount,memo) values(v_doc.id,p_account_id,p_account_allocated_amount,nullif(btrim(p_memo),''));
 else
  if p_party_id is null then raise exception 'Select a party or a general ledger account'; end if;
  if coalesce(p_account_allocated_amount,0)<>0 then raise exception 'General ledger allocation amount must be zero when matching a party'; end if;
  select * into v_party from public.parties where id=p_party_id and organization_id=v_doc.organization_id and is_active and case when v_doc.document_type in ('receipt','customer_refund') then party_kind in ('customer','both') else party_kind in ('supplier','both','subcontractor') end;
  if not found then raise exception 'Selected party does not match the voucher type'; end if;
  v_expected_invoice_type:=case when v_doc.document_type in ('receipt','customer_refund') then 'sales_invoice' else 'purchase_invoice' end;
  if p_invoice_document_id is null then if coalesce(p_allocated_amount,0)<>0 then raise exception 'Choose an invoice before entering an allocation amount'; end if;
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
  update public.cash_documents set party_id=p_party_id,production_order_id=null,subcontract_job_id=null where id=v_doc.id;
  delete from public.cash_document_account_allocations where cash_document_id=v_doc.id;
  delete from public.cash_document_allocations where cash_document_id=v_doc.id;
  if p_invoice_document_id is not null then insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount) values(v_doc.id,p_invoice_document_id,p_allocated_amount); end if;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data) values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.matched','cash_documents',v_doc.id,jsonb_build_object('party_id',p_party_id,'invoice_document_id',p_invoice_document_id,'allocated_amount',coalesce(p_allocated_amount,0),'account_id',p_account_id,'account_allocated_amount',coalesce(p_account_allocated_amount,0),'memo',p_memo));
end; $$;
revoke all on function private.update_cash_document_draft_match(uuid,uuid,uuid,numeric,uuid,numeric,text) from public;
grant execute on function private.update_cash_document_draft_match(uuid,uuid,uuid,numeric,uuid,numeric,text) to authenticated;

-- Posting: order-linked payment vouchers build their cost debit lines on the
-- same journal as the treasury credit lines, insert the order cost ledger row
-- (trigger guard skips a second journal), and revalue on-hand receipt layers
-- for the received-but-not-sold share exactly like late-cost after receipt.
-- Body copied from 20261214120000 with the cost-order branch added.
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
 update public.cash_documents set status='posted',journal_id=v_journal,posted_at=now() where id=v_doc.id;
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
   'cost_entry_id',v_cost_id));
 return v_journal;
end;$function$;

-- Posted cost-linked vouchers cannot be rewritten by the generic posted
-- voucher editor: their cost entry, split and stock revaluation would diverge
-- from the adjusted journal. An adjusting voucher/journal is required instead.
create or replace function public.edit_posted_cash_document(
  p_cash_document_id uuid, p_party_id uuid, p_cash_box_id uuid, p_bank_account_id uuid,
  p_document_date date, p_amount numeric, p_reference_number text, p_notes text, p_reason text
) returns void
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_linked boolean;
begin
  select (production_order_id is not null or subcontract_job_id is not null) into v_linked
  from public.cash_documents where id = p_cash_document_id;
  if coalesce(v_linked, false) then
    raise exception 'Payment vouchers linked to a cost order cannot be edited after posting; post an adjusting voucher instead'
      using errcode = '22023';
  end if;
  perform private.edit_posted_cash_document_impl($1, $2, $3, $4, $5, $6, $7, $8, $9);
end;
$function$;
revoke all on function public.edit_posted_cash_document(uuid,uuid,uuid,uuid,date,numeric,text,text,text) from public, anon;
grant execute on function public.edit_posted_cash_document(uuid,uuid,uuid,uuid,date,numeric,text,text,text) to authenticated, service_role;

-- Draft header edits: cost-order linked drafts have no invoice/account
-- allocations, so their amount is carried only by the voucher and its single
-- tender source. Keep the original allocation checks for every other voucher.
create or replace function private.update_cash_document_draft_header_impl(
  p_cash_document_id uuid,
  p_document_date date,
  p_amount numeric,
  p_reference_number text,
  p_notes text
) returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.cash_documents%rowtype;
  v_tender_count integer;
  v_tender_sum numeric := 0;
  v_alloc public.cash_document_allocations%rowtype;
  v_alloc_total numeric := 0;
  v_alloc_count integer := 0;
  v_account_alloc_total numeric := 0;
  v_account_alloc_count integer := 0;
  v_invoice public.documents%rowtype;
  v_invoice_total numeric;
  v_paid numeric;
  v_expected_type text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_doc from public.cash_documents where id = p_cash_document_id for update;
  if not found then raise exception 'Voucher not found' using errcode='P0002'; end if;
  if v_doc.status <> 'draft' then raise exception 'Only draft vouchers can be edited' using errcode='22023'; end if;
  if not private.has_permission('treasury.manage', v_doc.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
  if p_document_date is null or p_amount is null or p_amount <= 0
    or length(trim(coalesce(v_doc.currency_code, ''))) <> 3 then
    raise exception 'Voucher header is invalid' using errcode='22023';
  end if;

  select count(*), coalesce(sum(amount), 0) into v_tender_count, v_tender_sum
  from public.cash_document_tenders where cash_document_id = v_doc.id;
  if v_tender_count = 0 then
    v_tender_count := 1;
    v_tender_sum := v_doc.amount;
  end if;
  if round(v_tender_sum, 2) <> round(p_amount, 2) then
    if v_tender_count <> 1 then
      raise exception 'Mixed-source voucher total cannot change; edit its payment sources first' using errcode='23514';
    end if;
    update public.cash_document_tenders set amount = p_amount where cash_document_id = v_doc.id;
    v_tender_sum := p_amount;
  end if;

  select coalesce(sum(allocated_amount), 0), count(*) into v_alloc_total, v_alloc_count
  from public.cash_document_allocations where cash_document_id = v_doc.id;
  select coalesce(sum(allocated_amount), 0), count(*) into v_account_alloc_total, v_account_alloc_count
  from public.cash_document_account_allocations where cash_document_id = v_doc.id;
  if v_doc.production_order_id is null and v_doc.subcontract_job_id is null then
    if round(v_alloc_total + v_account_alloc_total, 2) <> round(p_amount, 2) then
      if v_alloc_count = 1 and v_account_alloc_count = 0 then
        update public.cash_document_allocations set allocated_amount = p_amount where cash_document_id = v_doc.id;
        v_alloc_total := p_amount;
      elsif v_alloc_count = 0 and v_account_alloc_count = 1 then
        update public.cash_document_account_allocations set allocated_amount = p_amount where cash_document_id = v_doc.id;
        v_account_alloc_total := p_amount;
      else
        raise exception 'Voucher amount must equal total allocations; re-match the voucher first' using errcode='23514';
      end if;
    end if;

    if v_alloc_count > 0 then
      v_expected_type := case when v_doc.document_type = 'receipt' then 'sales_invoice' else 'purchase_invoice' end;
      for v_alloc in select * from public.cash_document_allocations where cash_document_id = v_doc.id loop
        select * into v_invoice from public.documents d
        where d.id = v_alloc.invoice_document_id and d.organization_id = v_doc.organization_id
          and d.branch_id = v_doc.branch_id and d.party_id = v_doc.party_id
          and d.document_type = v_expected_type and d.status = 'posted'
          and d.currency_code = v_doc.currency_code
        for update;
        if not found then
          raise exception 'Invoice is not posted, does not belong to this party, or uses another currency' using errcode='22023';
        end if;
        select coalesce(sum(dl.line_total), 0) into v_invoice_total
        from public.document_lines dl where dl.document_id = v_invoice.id;
        select coalesce(sum(a.allocated_amount), 0) into v_paid
        from public.cash_document_allocations a
        join public.cash_documents cd on cd.id = a.cash_document_id
        where a.invoice_document_id = v_invoice.id and cd.status <> 'cancelled' and cd.id <> v_doc.id;
        if v_alloc.allocated_amount > v_invoice_total - v_paid + 0.005 then
          raise exception 'Allocation exceeds the outstanding invoice balance' using errcode='23514';
        end if;
      end loop;
    end if;
  elsif v_alloc_count > 0 or v_account_alloc_count > 0 then
    raise exception 'Cost-order vouchers cannot carry invoice or account allocations' using errcode='23514';
  end if;

  update public.cash_documents
  set document_date = p_document_date,
      amount = p_amount,
      reference_number = nullif(trim(p_reference_number), ''),
      notes = nullif(trim(p_notes), '')
  where id = v_doc.id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data)
  values (v_doc.organization_id, v_doc.branch_id, auth.uid(), 'treasury.voucher.header.updated', 'cash_documents', v_doc.id,
    jsonb_build_object('document_date', p_document_date, 'amount', p_amount,
      'reference_number', nullif(trim(p_reference_number), ''), 'notes', nullif(trim(p_notes), '')));
end;
$$;
