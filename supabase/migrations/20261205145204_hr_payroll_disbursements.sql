-- MS Factory ERP: payroll disbursements from cash boxes and bank accounts.
-- Separate from supplier/customer voucher allocations; no invoice allocation is involved.

create table if not exists public.hr_payroll_disbursements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  payroll_period_id uuid not null references public.hr_payroll_periods(id) on delete restrict,
  disbursement_number text not null,
  disbursement_date date not null,
  payment_method text not null check (payment_method in ('cash','bank','check','wallet')),
  cash_box_id uuid references public.cash_boxes(id),
  bank_account_id uuid references public.bank_accounts(id),
  currency_code char(3) not null references public.currencies(code),
  exchange_rate numeric(20,8) not null check (exchange_rate > 0),
  amount numeric(20,4) not null check (amount > 0),
  reference_number text,
  notes text,
  status text not null default 'draft' check (status in ('draft','approved','posted','cancelled')),
  approved_by uuid references public.profiles(id),
  approved_at timestamptz,
  journal_id uuid references public.journals(id),
  created_by uuid references public.profiles(id),
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (branch_id, disbursement_number),
  unique (journal_id),
  check (
    (payment_method = 'cash' and cash_box_id is not null and bank_account_id is null)
    or (payment_method in ('bank','check','wallet') and bank_account_id is not null and cash_box_id is null)
  )
);

create index if not exists hr_payroll_disbursements_period_idx
  on public.hr_payroll_disbursements(payroll_period_id, currency_code, status);

alter table public.hr_payroll_disbursements enable row level security;
drop policy if exists hr_payroll_disbursements_read on public.hr_payroll_disbursements;
create policy hr_payroll_disbursements_read on public.hr_payroll_disbursements
  for select to authenticated
  using (private.has_any_permission(array['hr.view','hr.manage','hr.payroll.post','treasury.view','treasury.manage'], branch_id));
grant select on public.hr_payroll_disbursements to authenticated;
revoke insert, update, delete on public.hr_payroll_disbursements from anon, authenticated;

create or replace function private.hr_create_payroll_disbursement_impl(
  p_period_id uuid, p_disbursement_date date, p_payment_method text,
  p_cash_box_id uuid, p_bank_account_id uuid, p_currency_code text,
  p_exchange_rate numeric, p_amount numeric, p_reference_number text, p_notes text
) returns uuid
language plpgsql security definer set search_path = ''
as $function$
declare
  v_period public.hr_payroll_periods%rowtype;
  v_account_currency text;
  v_payroll_rate numeric(20,8);
  v_total_due numeric(20,4);
  v_reserved numeric(20,4);
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_period from public.hr_payroll_periods where id=p_period_id for update;
  if not found or not private.has_permission('hr.payroll.post',v_period.branch_id)
     or not private.has_permission('treasury.manage',v_period.branch_id) then
    raise exception 'Payroll disbursement permission required' using errcode='42501';
  end if;
  if v_period.status<>'posted' then
    raise exception 'Only payroll periods posted to the ledger can be disbursed' using errcode='22023';
  end if;
  if p_disbursement_date is null or p_disbursement_date<v_period.period_end
     or p_payment_method not in ('cash','bank','check','wallet')
     or p_amount is null or p_amount<=0 or p_exchange_rate is null or p_exchange_rate<=0
     or length(trim(coalesce(p_currency_code,'')))<>3 then
    raise exception 'Disbursement details are invalid' using errcode='22023';
  end if;
  if p_payment_method='cash' then
    if p_cash_box_id is null or p_bank_account_id is not null then raise exception 'Select exactly one cash box' using errcode='22023'; end if;
    select currency_code into v_account_currency from public.cash_boxes
      where id=p_cash_box_id and branch_id=v_period.branch_id and is_active;
  else
    if p_bank_account_id is null or p_cash_box_id is not null then raise exception 'Select exactly one bank account' using errcode='22023'; end if;
    select currency_code into v_account_currency from public.bank_accounts
      where id=p_bank_account_id and branch_id=v_period.branch_id and is_active;
  end if;
  if v_account_currency is null or v_account_currency<>upper(p_currency_code) then
    raise exception 'Cash/bank account must be active, belong to this branch and match payroll currency' using errcode='22023';
  end if;
  select pj.exchange_rate into v_payroll_rate
  from public.hr_payroll_journals pj
  join public.journals accrual on accrual.id=pj.journal_id
  where pj.payroll_period_id=p_period_id
    and upper(pj.currency_code::text)=upper(p_currency_code)
    and accrual.status='posted'
    and not exists(select 1 from public.journals reversal
      where reversal.reversal_of=accrual.id and reversal.status='posted');
  if v_payroll_rate is null or abs(v_payroll_rate-p_exchange_rate)>0.00000001 then
    raise exception 'Disbursement exchange rate must match the approved payroll posting rate' using errcode='23514';
  end if;
  select coalesce(sum(net_salary),0) into v_total_due from public.hr_payroll_items
    where payroll_period_id=p_period_id and upper(currency_code::text)=upper(p_currency_code);
  select coalesce(sum(amount),0) into v_reserved from public.hr_payroll_disbursements
    where payroll_period_id=p_period_id and upper(currency_code::text)=upper(p_currency_code)
      and (status='approved' or (status='posted' and not exists(
        select 1 from public.journals reversal
        where reversal.reversal_of=hr_payroll_disbursements.journal_id and reversal.status='posted'
      )));
  if v_total_due<=0 or p_amount>v_total_due-v_reserved then
    raise exception 'Disbursement exceeds the remaining net payroll payable (% remaining)',greatest(v_total_due-v_reserved,0) using errcode='23514';
  end if;
  insert into public.hr_payroll_disbursements(
    organization_id,branch_id,payroll_period_id,disbursement_number,disbursement_date,
    payment_method,cash_box_id,bank_account_id,currency_code,exchange_rate,amount,
    reference_number,notes,status,created_by
  ) values (
    v_period.organization_id,v_period.branch_id,p_period_id,
    'HRPD-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,20)),
    p_disbursement_date,p_payment_method,p_cash_box_id,p_bank_account_id,
    upper(p_currency_code),p_exchange_rate,p_amount,nullif(trim(p_reference_number),''),
    nullif(trim(p_notes),''),'draft',auth.uid()
  ) returning id into v_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_period.organization_id,v_period.branch_id,auth.uid(),'hr.payroll.disbursement.created',
    'hr_payroll_disbursements',v_id,jsonb_build_object('period_id',p_period_id,'amount',p_amount,'currency',upper(p_currency_code)));
  return v_id;
end;
$function$;

create or replace function private.hr_approve_payroll_disbursement_impl(p_disbursement_id uuid)
returns void language plpgsql security definer set search_path=''
as $function$
declare v_doc public.hr_payroll_disbursements%rowtype; v_period public.hr_payroll_periods%rowtype;
  v_total_due numeric(20,4); v_reserved numeric(20,4);
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_doc from public.hr_payroll_disbursements where id=p_disbursement_id;
  if not found then raise exception 'Payroll disbursement not found' using errcode='P0002'; end if;
  select * into v_period from public.hr_payroll_periods where id=v_doc.payroll_period_id for update;
  select * into v_doc from public.hr_payroll_disbursements where id=p_disbursement_id for update;
  if not private.has_permission('hr.payroll.post',v_doc.branch_id)
     or not private.has_permission('treasury.manage',v_doc.branch_id) then
    raise exception 'Payroll disbursement permission required' using errcode='42501';
  end if;
  if v_period.status<>'posted' then raise exception 'Payroll period is no longer posted' using errcode='22023'; end if;
  if not exists(select 1 from public.hr_payroll_journals pj join public.journals accrual on accrual.id=pj.journal_id
    where pj.payroll_period_id=v_doc.payroll_period_id and upper(pj.currency_code::text)=upper(v_doc.currency_code::text)
      and accrual.status='posted' and not exists(select 1 from public.journals reversal
        where reversal.reversal_of=accrual.id and reversal.status='posted')) then
    raise exception 'Payroll accrual journal is missing or reversed' using errcode='23514';
  end if;
  if v_doc.status<>'draft' then raise exception 'Only draft disbursements can be approved' using errcode='22023'; end if;
  select coalesce(sum(net_salary),0) into v_total_due from public.hr_payroll_items
    where payroll_period_id=v_doc.payroll_period_id and upper(currency_code::text)=upper(v_doc.currency_code::text);
  select coalesce(sum(amount),0) into v_reserved from public.hr_payroll_disbursements
    where payroll_period_id=v_doc.payroll_period_id and upper(currency_code::text)=upper(v_doc.currency_code::text)
      and status in ('approved','posted');
  if v_doc.amount>v_total_due-v_reserved then
    raise exception 'Remaining payroll payable is insufficient for this disbursement' using errcode='23514';
  end if;
  update public.hr_payroll_disbursements set status='approved',approved_by=auth.uid(),approved_at=now()
    where id=p_disbursement_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'hr.payroll.disbursement.approved',
    'hr_payroll_disbursements',v_doc.id,jsonb_build_object('status','draft'),jsonb_build_object('status','approved'));
end;
$function$;

create or replace function private.hr_post_payroll_disbursement_impl(p_disbursement_id uuid)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare v_doc public.hr_payroll_disbursements%rowtype; v_period public.hr_payroll_periods%rowtype;
  v_cash_gl uuid; v_payable uuid; v_journal uuid; v_base_amount numeric(20,4);
  v_total_due numeric(20,4); v_reserved numeric(20,4);
  v_total_base_due numeric(20,4); v_paid_base numeric(20,4);
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_doc from public.hr_payroll_disbursements where id=p_disbursement_id;
  if not found then raise exception 'Payroll disbursement not found' using errcode='P0002'; end if;
  select * into v_period from public.hr_payroll_periods where id=v_doc.payroll_period_id for update;
  select * into v_doc from public.hr_payroll_disbursements where id=p_disbursement_id for update;
  if not private.has_permission('hr.payroll.post',v_doc.branch_id)
     or not private.has_permission('treasury.manage',v_doc.branch_id)
     or not private.has_permission('accounting.journal.create',v_doc.branch_id)
     or not private.has_permission('accounting.journal.post',v_doc.branch_id) then
    raise exception 'Payroll, treasury and accounting permissions are required' using errcode='42501';
  end if;
  if v_doc.status='posted' and v_doc.journal_id is not null then return v_doc.journal_id; end if;
  if v_period.status<>'posted' then raise exception 'Payroll period is no longer posted' using errcode='22023'; end if;
  if not exists(select 1 from public.hr_payroll_journals pj join public.journals accrual on accrual.id=pj.journal_id
    where pj.payroll_period_id=v_doc.payroll_period_id and upper(pj.currency_code::text)=upper(v_doc.currency_code::text)
      and accrual.status='posted' and not exists(select 1 from public.journals reversal
        where reversal.reversal_of=accrual.id and reversal.status='posted')) then
    raise exception 'Payroll accrual journal is missing or reversed' using errcode='23514';
  end if;
  if v_doc.status<>'approved' then raise exception 'Only approved disbursements can be posted' using errcode='22023'; end if;
  select coalesce(sum(net_salary),0) into v_total_due from public.hr_payroll_items
    where payroll_period_id=v_doc.payroll_period_id and upper(currency_code::text)=upper(v_doc.currency_code::text);
  select coalesce(sum(amount),0) into v_reserved from public.hr_payroll_disbursements
    where payroll_period_id=v_doc.payroll_period_id and upper(currency_code::text)=upper(v_doc.currency_code::text)
      and status='posted' and not exists(
        select 1 from public.journals reversal
        where reversal.reversal_of=hr_payroll_disbursements.journal_id and reversal.status='posted'
      );
  if v_doc.amount>v_total_due-v_reserved then
    raise exception 'Disbursement exceeds remaining payroll payable' using errcode='23514';
  end if;
  if v_doc.payment_method='cash' then
    select gl_account_id into v_cash_gl from public.cash_boxes
      where id=v_doc.cash_box_id and branch_id=v_doc.branch_id and is_active and currency_code=v_doc.currency_code;
  else
    select gl_account_id into v_cash_gl from public.bank_accounts
      where id=v_doc.bank_account_id and branch_id=v_doc.branch_id and is_active and currency_code=v_doc.currency_code;
  end if;
  select id into v_payable from public.chart_of_accounts
    where organization_id=v_doc.organization_id and account_code='2220' and is_active and allow_posting;
  if v_cash_gl is null or v_payable is null then
    raise exception 'Active cash/bank GL account and payroll payable account 2220 are required' using errcode='23514';
  end if;
  -- Match the payroll payable's base-currency carrying amount exactly on the final installment.
  -- Earlier partial installments use the locked payroll rate; the final one absorbs rounding residue.
  v_total_base_due:=round(v_total_due*v_doc.exchange_rate,2);
  select coalesce(sum(jl.debit),0) into v_paid_base
  from public.hr_payroll_disbursements prior
  join public.journal_lines jl on jl.journal_id=prior.journal_id
  where prior.payroll_period_id=v_doc.payroll_period_id
    and upper(prior.currency_code::text)=upper(v_doc.currency_code::text)
    and prior.status='posted' and jl.account_id=v_payable
    and not exists(select 1 from public.journals reversal
      where reversal.reversal_of=prior.journal_id and reversal.status='posted');

  if v_doc.amount>=v_total_due-v_reserved then
    v_base_amount:=v_total_base_due-v_paid_base;
  else
    v_base_amount:=round(v_doc.amount*v_doc.exchange_rate,2);
  end if;
  if v_base_amount<=0 then
    raise exception 'Converted disbursement amount must be greater than zero' using errcode='23514';
  end if;

  v_journal:=private.create_journal_draft_impl(v_doc.organization_id,v_doc.branch_id,
    v_doc.disbursement_number,v_doc.disbursement_date,'Payroll disbursement '||v_doc.disbursement_number,
    jsonb_build_array(
      jsonb_build_object('account_id',v_payable,'debit',v_base_amount,'credit',0,
        'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,'description','Payroll payable settlement'),
      jsonb_build_object('account_id',v_cash_gl,'debit',0,'credit',v_base_amount,
        'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,'description','Cash/bank payroll payment')
    ));
  perform private.post_journal_impl(v_journal);
  update public.hr_payroll_disbursements set status='posted',journal_id=v_journal,posted_at=now()
    where id=p_disbursement_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'hr.payroll.disbursement.posted',
    'hr_payroll_disbursements',v_doc.id,jsonb_build_object('status','approved'),
    jsonb_build_object('status','posted','journal_id',v_journal,'amount',v_doc.amount,'currency',v_doc.currency_code));
  return v_journal;
end;
$function$;

create or replace function private.hr_cancel_payroll_disbursement_impl(p_disbursement_id uuid)
returns void language plpgsql security definer set search_path=''
as $function$
declare v_doc public.hr_payroll_disbursements%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_doc from public.hr_payroll_disbursements where id=p_disbursement_id for update;
  if not found or not private.has_permission('hr.payroll.post',v_doc.branch_id)
     or not private.has_permission('treasury.manage',v_doc.branch_id) then
    raise exception 'Payroll disbursement permission required' using errcode='42501';
  end if;
  if v_doc.status not in ('draft','approved') then
    raise exception 'Only draft or approved disbursements can be cancelled; posted payments require a reversal journal' using errcode='22023';
  end if;
  update public.hr_payroll_disbursements set status='cancelled' where id=p_disbursement_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'hr.payroll.disbursement.cancelled',
    'hr_payroll_disbursements',v_doc.id,jsonb_build_object('status',v_doc.status),jsonb_build_object('status','cancelled'));
end;
$function$;

create or replace function public.hr_create_payroll_disbursement(
 p_period_id uuid,p_disbursement_date date,p_payment_method text,p_cash_box_id uuid,p_bank_account_id uuid,
 p_currency_code text,p_exchange_rate numeric,p_amount numeric,p_reference_number text,p_notes text
) returns uuid language sql set search_path=public,private,pg_temp
as $function$ select private.hr_create_payroll_disbursement_impl($1,$2,$3,$4,$5,$6,$7,$8,$9,$10); $function$;
create or replace function public.hr_approve_payroll_disbursement(p_disbursement_id uuid)
returns void language sql set search_path=public,private,pg_temp
as $function$ select private.hr_approve_payroll_disbursement_impl($1); $function$;
create or replace function public.hr_post_payroll_disbursement(p_disbursement_id uuid)
returns uuid language sql set search_path=public,private,pg_temp
as $function$ select private.hr_post_payroll_disbursement_impl($1); $function$;
create or replace function public.hr_cancel_payroll_disbursement(p_disbursement_id uuid)
returns void language sql set search_path=public,private,pg_temp
as $function$ select private.hr_cancel_payroll_disbursement_impl($1); $function$;

revoke all on function private.hr_create_payroll_disbursement_impl(uuid,date,text,uuid,uuid,text,numeric,numeric,text,text) from public,anon;
revoke all on function private.hr_approve_payroll_disbursement_impl(uuid) from public,anon;
revoke all on function private.hr_post_payroll_disbursement_impl(uuid) from public,anon;
revoke all on function private.hr_cancel_payroll_disbursement_impl(uuid) from public,anon;
grant execute on function private.hr_create_payroll_disbursement_impl(uuid,date,text,uuid,uuid,text,numeric,numeric,text,text) to authenticated;
grant execute on function private.hr_approve_payroll_disbursement_impl(uuid) to authenticated;
grant execute on function private.hr_post_payroll_disbursement_impl(uuid) to authenticated;
grant execute on function private.hr_cancel_payroll_disbursement_impl(uuid) to authenticated;

revoke all on function public.hr_create_payroll_disbursement(uuid,date,text,uuid,uuid,text,numeric,numeric,text,text) from public,anon;
revoke all on function public.hr_approve_payroll_disbursement(uuid) from public,anon;
revoke all on function public.hr_post_payroll_disbursement(uuid) from public,anon;
revoke all on function public.hr_cancel_payroll_disbursement(uuid) from public,anon;
grant execute on function public.hr_create_payroll_disbursement(uuid,date,text,uuid,uuid,text,numeric,numeric,text,text) to authenticated;
grant execute on function public.hr_approve_payroll_disbursement(uuid) to authenticated;
grant execute on function public.hr_post_payroll_disbursement(uuid) to authenticated;
grant execute on function public.hr_cancel_payroll_disbursement(uuid) to authenticated;
