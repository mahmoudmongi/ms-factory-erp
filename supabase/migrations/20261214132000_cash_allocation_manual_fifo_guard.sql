-- Cash allocation guard against manual-journal FIFO settlements
-- (risk treatment 2026-12-14, following 20261214131000): the treasury
-- picker already nets journal_settled_amount, but the RPC layer must
-- enforce the same bound so a voucher created or posted directly via
-- RPC cannot allocate to the portion of an invoice already settled by
-- posted manual journals attributed to the party (oldest-first).
--
-- private.invoice_manual_settlement_amount(invoice) computes exactly
-- the FIFO allocation used by dashboard_invoice_outstanding and
-- invoice_settlement_status for one invoice (pool = net unlinked
-- manual party lines on 1200/2100 in the settlement direction,
-- clamped >= 0, applied oldest document_date/id first in base
-- currency), returned in invoice currency. It is subtracted in:
--   * create_cash_document_draft_impl (draft-time outstanding check)
--   * validate_cash_document_allocations_impl (posting-time check for
--     receipt/payment allocations, and added to paid credit in the
--     customer/supplier refund branches. NOTE (auditor 2026-12-14): the
--     refund-branch addition is fail-closed — the manual amount is
--     capped by posted-only remaining, so it cannot exceed posted
--     voucher paid plus posted refunds and therefore does NOT by
--     itself enable a first refund against a journal-settled invoice;
--     it only keeps revalidation of already-posted refunds honest.
--     No excess refund is possible through it.)
-- Bodies below are copied from 20261214120000 (draft impl) and
-- 20261213140000 (allocation validator) with only these additions.

create or replace function private.invoice_manual_settlement_amount(p_invoice_document_id uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_invoice public.documents%rowtype;
  v_pool numeric := 0;
  v_result numeric := 0;
begin
  select * into v_invoice from public.documents
  where id = p_invoice_document_id and status = 'posted'
    and document_type in ('sales_invoice', 'purchase_invoice');
  if not found or v_invoice.party_id is null then return 0; end if;

  select greatest(sum(case when v_invoice.document_type = 'sales_invoice'
         then coalesce(jl.credit, 0) - coalesce(jl.debit, 0)
         else coalesce(jl.debit, 0) - coalesce(jl.credit, 0) end), 0)
  into v_pool
  from public.journal_lines jl
  join public.journals j
    on j.id = jl.journal_id and j.status = 'posted'
   and j.organization_id = v_invoice.organization_id
  where jl.party_id = v_invoice.party_id
    and jl.account_code = case when v_invoice.document_type = 'sales_invoice' then '1200' else '2100' end
    and not exists (select 1 from public.sales_invoices si where si.journal_id = j.id)
    and not exists (select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
    and not exists (select 1 from public.cash_documents cd where cd.journal_id = j.id and cd.organization_id = j.organization_id)
    and not exists (select 1 from public.sales_returns sr where sr.journal_id = j.id and sr.organization_id = j.organization_id)
    and not exists (select 1 from public.purchase_returns pr where pr.journal_id = j.id and pr.organization_id = j.organization_id);
  if coalesce(v_pool, 0) <= 0 then return 0; end if;

  with docs2 as (
    select d.id,
           greatest(
             greatest(coalesce((select sum(dl.line_total) from public.document_lines dl where dl.document_id = d.id), 0)
               - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0)
             - coalesce((select sum(a.allocated_amount) from public.cash_document_allocations a
                          join public.cash_documents cd on cd.id = a.cash_document_id and cd.status = 'posted'
                          where a.invoice_document_id = d.id
                            and ((d.document_type = 'sales_invoice' and cd.document_type = 'receipt')
                              or (d.document_type = 'purchase_invoice' and cd.document_type = 'payment'))), 0)
             - coalesce((select sum(r.total_amount) from public.sales_returns r where r.sales_invoice_document_id = d.id and r.status = 'posted'), 0)
             - coalesce((select sum(r.total_amount) from public.purchase_returns r where r.purchase_invoice_document_id = d.id and r.status = 'posted'), 0)
             + coalesce((select sum(a.allocated_amount) from public.cash_document_return_allocations a
                          join public.cash_documents cd on cd.id = a.cash_document_id and cd.status = 'posted' and cd.document_type = 'customer_refund'
                          join public.sales_returns r on r.id = a.sales_return_id and r.status = 'posted'
                          where r.sales_invoice_document_id = d.id), 0)
             + coalesce((select sum(a.allocated_amount) from public.cash_document_return_allocations a
                          join public.cash_documents cd on cd.id = a.cash_document_id and cd.status = 'posted' and cd.document_type = 'supplier_refund'
                          join public.purchase_returns r on r.id = a.purchase_return_id and r.status = 'posted'
                          where r.purchase_invoice_document_id = d.id), 0),
             0) * coalesce(nullif(d.exchange_rate, 0), 1) as rem_before_base
    from public.documents d
    where d.organization_id = v_invoice.organization_id
      and d.party_id = v_invoice.party_id
      and d.document_type = v_invoice.document_type
      and d.status = 'posted'
      and (d.document_date < v_invoice.document_date
        or (d.document_date = v_invoice.document_date and d.id <= v_invoice.id))
  )
  select least(
           greatest(v_pool - coalesce(sum(rem_before_base) filter (where id <> v_invoice.id), 0), 0),
           coalesce(max(rem_before_base) filter (where id = v_invoice.id), 0))
         / coalesce(nullif(v_invoice.exchange_rate, 0), 1)
  into v_result
  from docs2;
  return coalesce(v_result, 0);
end;
$function$;

revoke all on function private.invoice_manual_settlement_amount(uuid) from public, anon;
-- No direct EXECUTE for authenticated users (auditor 2026-12-14): the
-- only callers are the SECURITY DEFINER draft/validator implementations
-- above, which run as the owner. This mirrors least-privilege instead
-- of invoice_paid_amount's branch-permission pattern because the
-- helper must stay callable inside those definer contexts.
revoke all on function private.invoice_manual_settlement_amount(uuid) from authenticated;

-- ---------------------------------------------------------------------------
-- validate_cash_document_allocations_impl: body from
-- 20261213140000_tax_dormant_configuration.sql, additions marked MANUAL.
-- ---------------------------------------------------------------------------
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
  v_paid_total numeric;
  v_return_total numeric;
  v_settled_total numeric;
  v_outstanding numeric;
  v_manual numeric;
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
    select greatest(coalesce(sum(line_total),0)-coalesce(v_invoice.header_discount_amount,0)
      +coalesce(v_invoice.tax_amount,0),0) into v_total from public.document_lines where document_id=v_invoice.id;
    select coalesce(sum(a.allocated_amount),0) into v_reserved from public.cash_document_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     where a.invoice_document_id=v_invoice.id and cd.id<>v_doc.id and cd.status in ('draft','approved','posted');

    if v_doc.document_type='receipt' then
     select coalesce(sum(r.total_amount),0) into v_return_total
     from public.sales_returns r where r.sales_invoice_document_id=v_invoice.id and r.status='posted';
     select coalesce(sum(a.allocated_amount),0) into v_settled_total
     from public.cash_document_return_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     join public.sales_returns r on r.id=a.sales_return_id
     where r.sales_invoice_document_id=v_invoice.id and cd.status in ('draft','approved','posted');
    else
     select coalesce(sum(r.total_amount),0) into v_return_total
     from public.purchase_returns r where r.purchase_invoice_document_id=v_invoice.id and r.status='posted';
     select coalesce(sum(a.allocated_amount),0) into v_settled_total
     from public.cash_document_return_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     join public.purchase_returns r on r.id=a.purchase_return_id
     where r.purchase_invoice_document_id=v_invoice.id and cd.status in ('draft','approved','posted');
    end if;

    -- MANUAL: portion already settled by posted manual journals (FIFO).
    select coalesce(private.invoice_manual_settlement_amount(v_invoice.id),0) into v_manual;
    v_outstanding:=v_total-v_reserved-v_return_total+v_settled_total-v_manual;
    if v_alloc.allocated_amount>greatest(0,v_outstanding)+0.005 then
     raise exception 'Invoice outstanding balance changed after returns or settlements; review the allocation (remaining %)',greatest(0,v_outstanding) using errcode='23514';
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

     select greatest(coalesce(sum(line_total),0)-coalesce((select header_discount_amount from public.documents where id=v_sales.sales_invoice_document_id),0)
       +coalesce((select tax_amount from public.documents where id=v_sales.sales_invoice_document_id),0),0) into v_total
     from public.document_lines where document_id=v_sales.sales_invoice_document_id;
     select coalesce(sum(a.allocated_amount),0) into v_paid_total
     from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
     where a.invoice_document_id=v_sales.sales_invoice_document_id and cd.document_type='receipt' and cd.status='posted';
     -- MANUAL: journal-settled portion counts as paid credit.
     v_paid_total:=v_paid_total+coalesce(private.invoice_manual_settlement_amount(v_sales.sales_invoice_document_id),0);
     select coalesce(sum(r.total_amount),0) into v_return_total
     from public.sales_returns r where r.sales_invoice_document_id=v_sales.sales_invoice_document_id and r.status='posted';
     select coalesce(sum(a.allocated_amount),0) into v_settled_total
     from public.cash_document_return_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     join public.sales_returns r on r.id=a.sales_return_id
     where r.sales_invoice_document_id=v_sales.sales_invoice_document_id and cd.status in ('draft','approved','posted');
     if v_settled_total>greatest(0,v_paid_total+v_return_total-v_total)+0.005 then
      raise exception 'Customer refund exceeds the paid credit balance; available %',greatest(0,v_paid_total+v_return_total-v_total) using errcode='23514';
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

     select greatest(coalesce(sum(line_total),0)-coalesce((select header_discount_amount from public.documents where id=v_purchase.purchase_invoice_document_id),0)
       +coalesce((select tax_amount from public.documents where id=v_purchase.purchase_invoice_document_id),0),0) into v_total
     from public.document_lines where document_id=v_purchase.purchase_invoice_document_id;
     select coalesce(sum(a.allocated_amount),0) into v_paid_total
     from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
     where a.invoice_document_id=v_purchase.purchase_invoice_document_id and cd.document_type='payment' and cd.status='posted';
     -- MANUAL: journal-settled portion counts as paid credit.
     v_paid_total:=v_paid_total+coalesce(private.invoice_manual_settlement_amount(v_purchase.purchase_invoice_document_id),0);
     select coalesce(sum(r.total_amount),0) into v_return_total
     from public.purchase_returns r where r.purchase_invoice_document_id=v_purchase.purchase_invoice_document_id and r.status='posted';
     select coalesce(sum(a.allocated_amount),0) into v_settled_total
     from public.cash_document_return_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     join public.purchase_returns r on r.id=a.purchase_return_id
     where r.purchase_invoice_document_id=v_purchase.purchase_invoice_document_id and cd.status in ('draft','approved','posted');
     if v_settled_total>greatest(0,v_paid_total+v_return_total-v_total)+0.005 then
      raise exception 'Supplier refund collection exceeds the paid credit balance; available %',greatest(0,v_paid_total+v_return_total-v_total) using errcode='23514';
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
grant execute on function private.validate_cash_document_allocations_impl(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- create_cash_document_draft_impl: body from
-- 20261214120000_unify_invoice_outstanding_refund_direction.sql, addition
-- marked MANUAL (subtract the FIFO manual-journal settlement).
-- ---------------------------------------------------------------------------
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
  if p_bank_account_id is null or p_bank_account_id is not null then raise exception 'Select one bank account for bank/check/wallet vouchers' using errcode='22023'; end if;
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
