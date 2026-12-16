-- Expense/income vouchers without a party: the payment is charged to any
-- active posting account (shipping, utilities, miscellaneous, WIP, ...).
-- Posting already supports cash_document_account_allocations; this RPC only
-- closes the creation gap (the invoice-oriented RPC requires a party).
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
 p_account_allocations jsonb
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

 insert into public.cash_documents(
  organization_id, branch_id, document_type, document_number, document_date, party_id,
  payment_method, cash_box_id, bank_account_id, currency_code, exchange_rate, amount,
  reference_number, notes, status, created_by
 ) values (
  p_organization_id, p_branch_id, p_document_type, upper(trim(p_document_number)), p_document_date, null,
  p_payment_method, p_cash_box_id, p_bank_account_id, upper(p_currency_code), p_exchange_rate, p_amount,
  nullif(trim(p_reference_number),''), nullif(trim(p_notes),''), 'draft', auth.uid()
 ) returning id into v_id;

 for v_allocation in select value from jsonb_array_elements(p_account_allocations) loop
  insert into public.cash_document_account_allocations(cash_document_id, account_id, allocated_amount, memo)
  values (
   v_id,
   (v_allocation->>'account_id')::uuid,
   (v_allocation->>'allocated_amount')::numeric,
   nullif(trim(v_allocation->>'memo'),'')
  );
 end loop;

 insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data)
 values (
  p_organization_id, p_branch_id, auth.uid(), 'treasury.expense_voucher.created', 'cash_documents', v_id,
  jsonb_build_object('document_type', p_document_type, 'amount', p_amount, 'currency', upper(p_currency_code), 'account_allocations', p_account_allocations)
 );
 return v_id;
end;
$function$;

revoke all on function public.create_expense_voucher_draft(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb) from public, anon;
grant execute on function public.create_expense_voucher_draft(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb) to authenticated;
