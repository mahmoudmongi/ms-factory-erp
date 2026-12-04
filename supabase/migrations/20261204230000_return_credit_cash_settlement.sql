-- Extend the treasury voucher ledger to settle posted customer/supplier return credits.
-- Customer refunds pay out cash/bank against AR; supplier refunds collect cash/bank against AP.

alter table public.cash_documents
  drop constraint if exists cash_documents_document_type_check;
alter table public.cash_documents
  add constraint cash_documents_document_type_check
  check (document_type in ('receipt','payment','customer_refund','supplier_refund'));

create table if not exists public.cash_document_return_allocations (
  id uuid primary key default gen_random_uuid(),
  cash_document_id uuid not null references public.cash_documents(id) on delete restrict,
  sales_return_id uuid references public.sales_returns(id) on delete restrict,
  purchase_return_id uuid references public.purchase_returns(id) on delete restrict,
  allocated_amount numeric(20,4) not null check (allocated_amount > 0),
  created_at timestamptz not null default now(),
  check ((sales_return_id is not null and purchase_return_id is null)
      or (sales_return_id is null and purchase_return_id is not null))
);

create index if not exists cash_document_return_allocations_sales_return_idx
  on public.cash_document_return_allocations(sales_return_id)
  where sales_return_id is not null;
create index if not exists cash_document_return_allocations_purchase_return_idx
  on public.cash_document_return_allocations(purchase_return_id)
  where purchase_return_id is not null;
create index if not exists cash_document_return_allocations_document_idx
  on public.cash_document_return_allocations(cash_document_id);

alter table public.cash_document_return_allocations enable row level security;
create policy cash_document_return_allocations_select
  on public.cash_document_return_allocations
  for select to authenticated
  using (exists(
    select 1 from public.cash_documents d
    where d.id=cash_document_id
      and private.has_any_permission(array['treasury.view','treasury.manage','reports.view'],d.branch_id)
  ));
revoke all on public.cash_document_return_allocations from public,anon,authenticated;
grant select on public.cash_document_return_allocations to authenticated;

create or replace function private.create_return_cash_document_draft_impl(
 p_organization_id uuid,
 p_branch_id uuid,
 p_document_type text,
 p_document_number text,
 p_document_date date,
 p_return_id uuid,
 p_payment_method text,
 p_cash_box_id uuid,
 p_bank_account_id uuid,
 p_currency_code text,
 p_exchange_rate numeric,
 p_amount numeric,
 p_reference_number text,
 p_notes text
) returns uuid
language plpgsql
security definer
set search_path=''
as $function$
declare
 v_sales public.sales_returns%rowtype;
 v_purchase public.purchase_returns%rowtype;
 v_party_id uuid;
 v_total numeric;
 v_reserved numeric;
 v_currency text;
 v_rate numeric;
 v_id uuid;
 v_account_currency text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('treasury.manage',p_branch_id) then
  raise exception 'Treasury management permission required' using errcode='42501';
 end if;
 if not exists(select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id) then
  raise exception 'Branch does not belong to organization' using errcode='22023';
 end if;
 if p_document_type not in ('customer_refund','supplier_refund')
   or nullif(trim(p_document_number),'') is null or p_document_date is null
   or p_amount is null or p_amount<=0 or p_exchange_rate is null or p_exchange_rate<=0
   or length(trim(coalesce(p_currency_code,'')))<>3
   or p_payment_method not in ('cash','bank','check','wallet') then
  raise exception 'Return settlement header is invalid' using errcode='22023';
 end if;

 if p_document_type='customer_refund' then
  select * into v_sales from public.sales_returns
  where id=p_return_id and organization_id=p_organization_id and branch_id=p_branch_id
  for update;
  if not found or v_sales.status<>'posted' or v_sales.journal_id is null then
   raise exception 'A posted customer return with an accounting credit is required' using errcode='22023';
  end if;
  v_party_id:=v_sales.party_id;v_total:=v_sales.total_amount;v_currency:=v_sales.currency_code;v_rate:=v_sales.exchange_rate;
  select coalesce(sum(a.allocated_amount),0) into v_reserved
  from public.cash_document_return_allocations a
  join public.cash_documents d on d.id=a.cash_document_id
  where a.sales_return_id=p_return_id and d.status in ('draft','approved','posted');
 else
  select * into v_purchase from public.purchase_returns
  where id=p_return_id and organization_id=p_organization_id and branch_id=p_branch_id
  for update;
  if not found or v_purchase.status<>'posted' or v_purchase.journal_id is null then
   raise exception 'A posted supplier return with an accounting credit is required' using errcode='22023';
  end if;
  v_party_id:=v_purchase.party_id;v_total:=v_purchase.total_amount;v_currency:=v_purchase.currency_code;v_rate:=v_purchase.exchange_rate;
  select coalesce(sum(a.allocated_amount),0) into v_reserved
  from public.cash_document_return_allocations a
  join public.cash_documents d on d.id=a.cash_document_id
  where a.purchase_return_id=p_return_id and d.status in ('draft','approved','posted');
 end if;

 if upper(p_currency_code)<>v_currency or abs(p_exchange_rate-v_rate)>0.000001 then
  raise exception 'Settlement currency and exchange rate must match the return credit note' using errcode='22023';
 end if;
 if p_amount>v_total-v_reserved+0.005 then
  raise exception 'Settlement amount exceeds the remaining return credit (remaining %)',v_total-v_reserved using errcode='23514';
 end if;

 if p_payment_method='cash' then
  if p_cash_box_id is null or p_bank_account_id is not null then
   raise exception 'Select exactly one cash box for a cash settlement' using errcode='22023';
  end if;
  select currency_code into v_account_currency from public.cash_boxes
  where id=p_cash_box_id and branch_id=p_branch_id and is_active;
 else
  if p_bank_account_id is null or p_cash_box_id is not null then
   raise exception 'Select exactly one bank account for a bank/check/wallet settlement' using errcode='22023';
  end if;
  select currency_code into v_account_currency from public.bank_accounts
  where id=p_bank_account_id and branch_id=p_branch_id and is_active;
 end if;
 if v_account_currency is null or v_account_currency<>upper(p_currency_code) then
  raise exception 'Cash/bank account currency must match the return currency' using errcode='22023';
 end if;

 insert into public.cash_documents(
  organization_id,branch_id,document_type,document_number,document_date,party_id,
  payment_method,cash_box_id,bank_account_id,currency_code,exchange_rate,amount,
  reference_number,notes,status,created_by
 ) values(
  p_organization_id,p_branch_id,p_document_type,upper(trim(p_document_number)),p_document_date,v_party_id,
  p_payment_method,p_cash_box_id,p_bank_account_id,upper(p_currency_code),p_exchange_rate,p_amount,
  nullif(trim(p_reference_number),''),nullif(trim(p_notes),''),'draft',auth.uid()
 ) returning id into v_id;

 insert into public.cash_document_return_allocations(
  cash_document_id,sales_return_id,purchase_return_id,allocated_amount
 ) values(
  v_id,
  case when p_document_type='customer_refund' then p_return_id else null end,
  case when p_document_type='supplier_refund' then p_return_id else null end,
  p_amount
 );

 perform private.validate_cash_document_allocations_impl(v_id);

 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,p_branch_id,auth.uid(),'treasury.return_settlement.created','cash_documents',v_id,
  jsonb_build_object('document_type',p_document_type,'return_id',p_return_id,'amount',p_amount,'currency',upper(p_currency_code)));
 return v_id;
end
$function$;

create or replace function public.create_return_cash_document_draft(
 p_organization_id uuid,p_branch_id uuid,p_document_type text,p_document_number text,
 p_document_date date,p_return_id uuid,p_payment_method text,p_cash_box_id uuid,
 p_bank_account_id uuid,p_currency_code text,p_exchange_rate numeric,p_amount numeric,
 p_reference_number text default null,p_notes text default null
) returns uuid
language sql
set search_path='public','private','pg_temp'
as $function$
 select private.create_return_cash_document_draft_impl(
  p_organization_id,p_branch_id,p_document_type,p_document_number,p_document_date,p_return_id,
  p_payment_method,p_cash_box_id,p_bank_account_id,p_currency_code,p_exchange_rate,p_amount,
  p_reference_number,p_notes
 );
$function$;

revoke all on function private.create_return_cash_document_draft_impl(uuid,uuid,text,text,date,uuid,text,uuid,uuid,text,numeric,numeric,text,text) from public,anon,authenticated;
grant execute on function private.create_return_cash_document_draft_impl(uuid,uuid,text,text,date,uuid,text,uuid,uuid,text,numeric,numeric,text,text) to authenticated;
revoke all on function public.create_return_cash_document_draft(uuid,uuid,text,text,date,uuid,text,uuid,uuid,text,numeric,numeric,text,text) from public,anon;
grant execute on function public.create_return_cash_document_draft(uuid,uuid,text,text,date,uuid,text,uuid,uuid,text,numeric,numeric,text,text) to authenticated;

create or replace function private.validate_cash_document_allocations_impl(p_cash_document_id uuid)
returns void
language plpgsql
security definer
set search_path=''
as $function$
declare
 v_doc public.cash_documents%rowtype;
 v_alloc record;
 v_invoice public.documents%rowtype;
 v_sales public.sales_returns%rowtype;
 v_purchase public.purchase_returns%rowtype;
 v_total numeric;
 v_reserved numeric;
 v_sum numeric:=0;
 v_expected text;
begin
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Cash voucher not found' using errcode='P0002'; end if;

 if v_doc.document_type in ('receipt','payment') then
  v_expected:=case when v_doc.document_type='receipt' then 'sales_invoice' else 'purchase_invoice' end;
  for v_alloc in select invoice_document_id,allocated_amount from public.cash_document_allocations where cash_document_id=v_doc.id loop
   select * into v_invoice from public.documents d where d.id=v_alloc.invoice_document_id
    and d.organization_id=v_doc.organization_id and d.branch_id=v_doc.branch_id
    and d.party_id=v_doc.party_id and d.document_type=v_expected and d.status='posted'
    and d.currency_code=v_doc.currency_code for update;
   if not found then raise exception 'Allocated invoice is no longer eligible for settlement' using errcode='23514'; end if;
   if abs(v_invoice.exchange_rate-v_doc.exchange_rate)>0.000001 then
    raise exception 'Invoice and voucher exchange rates differ' using errcode='23514';
   end if;
   select coalesce(sum(line_total),0) into v_total from public.document_lines where document_id=v_invoice.id;
   select coalesce(sum(a.allocated_amount),0) into v_reserved from public.cash_document_allocations a
    join public.cash_documents cd on cd.id=a.cash_document_id
    where a.invoice_document_id=v_invoice.id and cd.id<>v_doc.id and cd.status in ('draft','approved','posted');
   if v_alloc.allocated_amount>v_total-v_reserved+0.005 then
    raise exception 'Invoice outstanding balance changed; review the allocation' using errcode='23514';
   end if;
   v_sum:=v_sum+v_alloc.allocated_amount;
  end loop;
 else
  if v_doc.document_type not in ('customer_refund','supplier_refund') then
   raise exception 'Unsupported cash voucher type' using errcode='22023';
  end if;
  for v_alloc in
   select sales_return_id,purchase_return_id,allocated_amount
   from public.cash_document_return_allocations where cash_document_id=v_doc.id
  loop
   if v_doc.document_type='customer_refund' then
    if v_alloc.sales_return_id is null or v_alloc.purchase_return_id is not null then
     raise exception 'Customer refund must allocate to a customer sales return' using errcode='23514';
    end if;
    select * into v_sales from public.sales_returns
    where id=v_alloc.sales_return_id and organization_id=v_doc.organization_id
      and branch_id=v_doc.branch_id and party_id=v_doc.party_id and status='posted'
      and currency_code=v_doc.currency_code and journal_id is not null
    for update;
    if not found or abs(v_sales.exchange_rate-v_doc.exchange_rate)>0.000001 then
     raise exception 'Customer return credit note is no longer eligible for refund' using errcode='23514';
    end if;
    select coalesce(sum(a.allocated_amount),0) into v_reserved
    from public.cash_document_return_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
    where a.sales_return_id=v_sales.id and cd.id<>v_doc.id and cd.status in ('draft','approved','posted');
    if v_alloc.allocated_amount>v_sales.total_amount-v_reserved+0.005 then
     raise exception 'Customer refund exceeds the remaining credit note balance' using errcode='23514';
    end if;
   else
    if v_alloc.purchase_return_id is null or v_alloc.sales_return_id is not null then
     raise exception 'Supplier refund must allocate to a supplier purchase return' using errcode='23514';
    end if;
    select * into v_purchase from public.purchase_returns
    where id=v_alloc.purchase_return_id and organization_id=v_doc.organization_id
      and branch_id=v_doc.branch_id and party_id=v_doc.party_id and status='posted'
      and currency_code=v_doc.currency_code and journal_id is not null
    for update;
    if not found or abs(v_purchase.exchange_rate-v_doc.exchange_rate)>0.000001 then
     raise exception 'Supplier return credit note is no longer eligible for collection' using errcode='23514';
    end if;
    select coalesce(sum(a.allocated_amount),0) into v_reserved
    from public.cash_document_return_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
    where a.purchase_return_id=v_purchase.id and cd.id<>v_doc.id and cd.status in ('draft','approved','posted');
    if v_alloc.allocated_amount>v_purchase.total_amount-v_reserved+0.005 then
     raise exception 'Supplier refund collection exceeds the remaining credit note balance' using errcode='23514';
    end if;
   end if;
   v_sum:=v_sum+v_alloc.allocated_amount;
  end loop;
 end if;

 if round(v_sum,2)<>round(v_doc.amount,2) or v_sum<=0 then
  raise exception 'Voucher allocations do not equal voucher amount' using errcode='23514';
 end if;
end
$function$;

create or replace function private.post_cash_document_impl(p_cash_document_id uuid)
returns uuid
language plpgsql
security definer
set search_path=''
as $function$
declare
 v_doc public.cash_documents%rowtype;
 v_gl_account uuid;
 v_control_account uuid;
 v_journal uuid;
 v_base_amount numeric;
 v_account_code text;
 v_cash_debit numeric;
 v_cash_credit numeric;
 v_control_debit numeric;
 v_control_credit numeric;
 v_description text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Cash voucher not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',v_doc.branch_id) then
  raise exception 'Treasury management permission required' using errcode='42501';
 end if;
 if not private.has_permission('accounting.journal.create',v_doc.branch_id)
   or not private.has_permission('accounting.journal.post',v_doc.branch_id) then
  raise exception 'Accounting journal create and post permissions are required' using errcode='42501';
 end if;
 if v_doc.status<>'approved' then raise exception 'Only approved cash vouchers can be posted' using errcode='22023'; end if;
 perform private.validate_cash_document_allocations_impl(v_doc.id);

 if v_doc.payment_method='cash' then
  select gl_account_id into v_gl_account from public.cash_boxes
  where id=v_doc.cash_box_id and branch_id=v_doc.branch_id and is_active;
 else
  select gl_account_id into v_gl_account from public.bank_accounts
  where id=v_doc.bank_account_id and branch_id=v_doc.branch_id and is_active;
 end if;

 v_account_code:=case when v_doc.document_type in ('receipt','customer_refund') then '1200' else '2100' end;
 select id into v_control_account from public.chart_of_accounts
 where organization_id=v_doc.organization_id and account_code=v_account_code and is_active and allow_posting;
 if v_gl_account is null or v_control_account is null then
  raise exception 'Cash/bank GL account or control account % is not configured',v_account_code using errcode='22023';
 end if;

 v_base_amount:=round(v_doc.amount*v_doc.exchange_rate,2);
 v_cash_debit:=case when v_doc.document_type in ('receipt','supplier_refund') then v_base_amount else 0 end;
 v_cash_credit:=case when v_doc.document_type in ('payment','customer_refund') then v_base_amount else 0 end;
 v_control_debit:=case when v_doc.document_type in ('payment','customer_refund') then v_base_amount else 0 end;
 v_control_credit:=case when v_doc.document_type in ('receipt','supplier_refund') then v_base_amount else 0 end;
 v_description:=case v_doc.document_type
  when 'receipt' then 'Cash receipt '
  when 'payment' then 'Cash payment '
  when 'customer_refund' then 'Customer return refund '
  else 'Supplier return credit collection '
 end;

 v_journal:=private.create_journal_draft_impl(
  v_doc.organization_id,v_doc.branch_id,'JV-'||v_doc.document_number,v_doc.document_date,
  v_description||v_doc.document_number,
  jsonb_build_array(
   jsonb_build_object('account_id',v_gl_account,'debit',v_cash_debit,'credit',v_cash_credit,
     'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,'description',v_doc.document_number),
   jsonb_build_object('account_id',v_control_account,'debit',v_control_debit,'credit',v_control_credit,
     'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,'description',v_doc.document_number)
  )
 );
 perform private.post_journal_impl(v_journal);
 update public.cash_documents set status='posted',journal_id=v_journal,posted_at=now() where id=v_doc.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.posted','cash_documents',v_doc.id,
  jsonb_build_object('status','approved'),jsonb_build_object('status','posted','journal_id',v_journal,'base_amount',v_base_amount));
 return v_journal;
end
$function$;
