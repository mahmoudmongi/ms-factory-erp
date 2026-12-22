-- Fix the bank/check/wallet guard in cash voucher drafting.
-- The previous condition was always true (p_bank_account_id is null OR is not null),
-- so every bank voucher was rejected before reaching the account lookup.

begin;

create or replace function private.create_cash_document_draft_impl(p_organization_id uuid, p_branch_id uuid, p_document_type text, p_document_number text, p_document_date date, p_party_id uuid, p_payment_method text, p_cash_box_id uuid, p_bank_account_id uuid, p_currency_code text, p_exchange_rate numeric, p_amount numeric, p_reference_number text, p_notes text, p_allocations jsonb)
 returns uuid
 language plpgsql
 security definer
 set search_path = ''
as $function$
declare v_party public.parties%rowtype;v_id uuid;v_account_currency text;v_allocation jsonb;v_invoice public.documents%rowtype;
 v_invoice_total numeric;v_paid numeric;v_return_total numeric:=0;v_refund_total numeric:=0;v_allocated numeric:=0;v_expected_type text;v_party_settlement boolean:=false;v_manual numeric:=0;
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
  if abs(coalesce(v_invoice.exchange_rate,1)-p_exchange_rate)>0.000001 then
   raise exception 'Invoice and voucher exchange rates differ' using errcode='23514'; end if;
  if p_document_type='receipt' and not exists(select 1 from public.sales_invoices si where si.document_id=v_invoice.id and si.journal_id is not null)
   then raise exception 'Sales invoice has no posted accounting journal' using errcode='22023'; end if;
  if p_document_type='payment' and not exists(select 1 from public.purchase_invoices pi where pi.document_id=v_invoice.id and pi.journal_id is not null)
   then raise exception 'Purchase invoice has no posted accounting journal' using errcode='22023'; end if;
  select greatest(coalesce(sum(dl.line_total),0)-coalesce(v_invoice.header_discount_amount,0)+coalesce(v_invoice.tax_amount,0),0) into v_invoice_total from public.document_lines dl where dl.document_id=v_invoice.id;
  select coalesce(sum(a.allocated_amount),0) into v_paid
   from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
   where a.invoice_document_id=v_invoice.id and cd.status in ('draft','approved','posted');
  if p_document_type='receipt' then
   select coalesce(sum(r.total_amount),0) into v_return_total
    from public.sales_returns r where r.sales_invoice_document_id=v_invoice.id and r.status='posted';
   select coalesce(sum(a.allocated_amount),0) into v_refund_total
    from public.cash_document_return_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
    join public.sales_returns r on r.id=a.sales_return_id
    where r.sales_invoice_document_id=v_invoice.id and cd.status in ('draft','approved','posted');
  else
   select coalesce(sum(r.total_amount),0) into v_return_total
    from public.purchase_returns r where r.purchase_invoice_document_id=v_invoice.id and r.status='posted';
   select coalesce(sum(a.allocated_amount),0) into v_refund_total
    from public.cash_document_return_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
    join public.purchase_returns r on r.id=a.purchase_return_id
    where r.purchase_invoice_document_id=v_invoice.id and cd.status in ('draft','approved','posted');
  end if;
  -- MANUAL: portion already settled by posted manual journals (FIFO).
  select coalesce(private.invoice_manual_settlement_amount(v_invoice.id),0) into v_manual;
  v_allocated:=v_allocated+(v_allocation->>'allocated_amount')::numeric;
  if (v_allocation->>'allocated_amount')::numeric>greatest(0,v_invoice_total-v_paid-v_return_total+v_refund_total-v_manual)+0.005 then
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

commit;
