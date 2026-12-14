-- Accounting unification (audit 2026-12-14, user-approved decisions):
--   * ONE outstanding definition everywhere: net invoice total
--     (sum(line_total) - header_discount_amount + tax_amount)
--     - posted allocations of the matching cash type (receipt->sales,
--       payment->purchase)
--     - POSTED returns only
--     + posted return refunds (customer_refund/supplier_refund) tied to
--       posted returns.
--   * party_balances invoice term gains tax_amount so the ledger balance
--     matches the 1200/2100 control journals once tax is enabled (dormant
--     zero today; no numeric change on current data).
--   * post_cash_document_impl: customer_refund/supplier_refund control
--     directions corrected (customer_refund DEBITS 1200, supplier_refund
--     CREDITS 2100; they were reversed) and the allocation validator is
--     re-run at posting time.
--   * create_cash_document_draft_impl: draft-time outstanding check uses
--     the same net formula (header discount, tax, posted returns,
--     refund settlements, exchange-rate match) as the validator.
--   * Sales/purchase discounts stay NETTED in the invoice total
--     (user-approved 2026-12-14; no gross 4110/4910 presentation change).
--   * Historical manual journals on 1200/2100 without invoice links are
--     NOT auto-adjusted here: they are under journal-by-journal manual
--     review (docs/ACCOUNTING_RECONCILIATION_LEDGER_REVIEW.md).

-- ---------------------------------------------------------------------------
-- party_balances: body copied from 20261213154000 with tax_amount added to
-- the invoice term (settlement basis, matching the control journals).
-- ---------------------------------------------------------------------------
create or replace function public.party_balances(
  p_organization_id uuid,
  p_as_of_date date
)
returns table(
  party_id uuid,
  balance numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_organization_id is null then
    raise exception 'A valid organization is required' using errcode = '22023';
  end if;
  if not private.has_org_permission(
       array['dashboard.view','sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','purchases.receive','accounting.view','treasury.view','treasury.manage','reports.view','settings.view','settings.manage','parties.view','parties.manage'],
       p_organization_id) then
    raise exception 'Party balance permission required' using errcode = '42501';
  end if;

  return query
  with movements as (
    select d.party_id as mv_party_id,
           case d.document_type
             when 'sales_invoice' then 1
             when 'sales' then 1
             when 'purchase_invoice' then -1
             when 'purchase' then -1
             else 0
           end
           * greatest(coalesce((
               select sum(dl.line_total) from public.document_lines dl
               where dl.document_id = d.id
             ), 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0)
           * (case when d.exchange_rate is null or d.exchange_rate <= 0
                   then 1 else d.exchange_rate end) as mv_amount
    from public.documents d
    where d.organization_id = p_organization_id
      and d.status = 'posted'
      and d.party_id is not null
      and (p_as_of_date is null or d.document_date <= p_as_of_date)
    union all
    select c.party_id,
           case c.document_type
             when 'payment' then 1
             when 'customer_refund' then 1
             when 'receipt' then -1
             when 'supplier_refund' then -1
             else 0
           end
           * coalesce(c.amount, 0)
           * (case when c.exchange_rate is null or c.exchange_rate <= 0
                   then 1 else c.exchange_rate end)
    from public.cash_documents c
    where c.organization_id = p_organization_id
      and c.status = 'posted'
      and c.party_id is not null
      and (p_as_of_date is null or c.document_date <= p_as_of_date)
    union all
    select r.party_id,
           -coalesce(r.total_amount, 0)
           * (case when r.exchange_rate is null or r.exchange_rate <= 0
                   then 1 else r.exchange_rate end)
    from public.sales_returns r
    where r.organization_id = p_organization_id
      and r.status = 'posted'
      and r.party_id is not null
      and (p_as_of_date is null or r.return_date <= p_as_of_date)
    union all
    select r.party_id,
           coalesce(r.total_amount, 0)
           * (case when r.exchange_rate is null or r.exchange_rate <= 0
                   then 1 else r.exchange_rate end)
    from public.purchase_returns r
    where r.organization_id = p_organization_id
      and r.status = 'posted'
      and r.party_id is not null
      and (p_as_of_date is null or r.return_date <= p_as_of_date)
    union all
    select jl.party_id, coalesce(jl.debit, 0) - coalesce(jl.credit, 0)
    from public.journal_lines jl
    join public.journals j
      on j.id = jl.journal_id
     and j.organization_id = p_organization_id
     and j.status = 'posted'
     and (p_as_of_date is null or j.journal_date <= p_as_of_date)
    where jl.account_code in ('1200', '2100')
      and jl.party_id is not null
      and not exists (
        select 1 from public.sales_invoices si where si.journal_id = j.id)
      and not exists (
        select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
      and not exists (
        select 1 from public.cash_documents cd
        where cd.journal_id = j.id and cd.organization_id = p_organization_id)
      and not exists (
        select 1 from public.sales_returns sr
        where sr.journal_id = j.id and sr.organization_id = p_organization_id)
      and not exists (
        select 1 from public.purchase_returns pr
        where pr.journal_id = j.id and pr.organization_id = p_organization_id)
  )
  select m.mv_party_id, coalesce(sum(m.mv_amount), 0)
  from movements m
  where m.mv_party_id is not null
  group by m.mv_party_id;
end;
$function$;

revoke all on function public.party_balances(uuid,date) from public, anon;
grant execute on function public.party_balances(uuid,date) to authenticated;

comment on function public.party_balances(uuid,date) is
'Unified party balances (debit positive) across the organization up to an optional as-of date: posted invoices net of header discount plus tax_amount, posted cash documents, posted returns, and manual 1200/2100 journal lines not linked to a source document. Server-side replacement for the full-history client aggregation in lib/partyBalances. Revised 20261214120000: tax_amount added to the invoice term.';

-- ---------------------------------------------------------------------------
-- dashboard_invoice_outstanding: unified remaining definition.
-- Changes from 20261213154000: tax_amount in the invoice total, allocations
-- filtered to the matching cash type (receipt for sales, payment for
-- purchases), returns and refunds restricted to POSTED returns (draft
-- returns no longer reduce outstanding), refunds restricted to
-- customer_refund/supplier_refund posted cash documents.
-- ---------------------------------------------------------------------------
create or replace function public.dashboard_invoice_outstanding(
  p_branch_id uuid,
  p_as_of_date date
)
returns table(
  invoice_id uuid,
  document_type text,
  party_id uuid,
  document_date date,
  due_date date,
  exchange_rate numeric,
  invoice_total numeric,
  remaining numeric,
  paid_amount numeric,
  returned_amount numeric,
  refunded_amount numeric,
  document_number text,
  currency_code text
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['dashboard.view','sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','purchases.receive','accounting.view','reports.view','treasury.view','treasury.manage'], p_branch_id) then
    raise exception 'Invoice outstanding permission required' using errcode = '42501';
  end if;

  return query
  with docs as (
    select d.*
    from public.documents d
    where d.branch_id = p_branch_id
      and d.status = 'posted'
      and d.document_type in ('sales_invoice', 'purchase_invoice')
      and (p_as_of_date is null or d.document_date <= p_as_of_date)
  ),
  line_totals as (
    select dl.document_id, coalesce(sum(dl.line_total), 0) as subtotal
    from public.document_lines dl
    join docs d on d.id = dl.document_id
    group by dl.document_id
  ),
  paid as (
    select a.invoice_document_id, coalesce(sum(a.allocated_amount), 0) as paid_amount
    from public.cash_document_allocations a
    join public.cash_documents cd
      on cd.id = a.cash_document_id and cd.status = 'posted'
    join docs d on d.id = a.invoice_document_id
    where (d.document_type = 'sales_invoice' and cd.document_type = 'receipt')
       or (d.document_type = 'purchase_invoice' and cd.document_type = 'payment')
    group by a.invoice_document_id
  ),
  returned as (
    select r.sales_invoice_document_id as agg_invoice_id,
           coalesce(sum(r.total_amount), 0) as returned_amount
    from public.sales_returns r
    join docs d on d.id = r.sales_invoice_document_id
    where r.status = 'posted'
    group by r.sales_invoice_document_id
    union all
    select r.purchase_invoice_document_id,
           coalesce(sum(r.total_amount), 0)
    from public.purchase_returns r
    join docs d on d.id = r.purchase_invoice_document_id
    where r.status = 'posted'
    group by r.purchase_invoice_document_id
  ),
  returned_totals as (
    select r.agg_invoice_id, coalesce(sum(r.returned_amount), 0) as returned_amount
    from returned r group by r.agg_invoice_id
  ),
  refunded as (
    select r.sales_invoice_document_id as agg_invoice_id,
           coalesce(sum(a.allocated_amount), 0) as refunded_amount
    from public.cash_document_return_allocations a
    join public.cash_documents cd
      on cd.id = a.cash_document_id and cd.status = 'posted' and cd.document_type = 'customer_refund'
    join public.sales_returns r on r.id = a.sales_return_id and r.status = 'posted'
    join docs d on d.id = r.sales_invoice_document_id
    group by r.sales_invoice_document_id
    union all
    select r.purchase_invoice_document_id,
           coalesce(sum(a.allocated_amount), 0)
    from public.cash_document_return_allocations a
    join public.cash_documents cd
      on cd.id = a.cash_document_id and cd.status = 'posted' and cd.document_type = 'supplier_refund'
    join public.purchase_returns r on r.id = a.purchase_return_id and r.status = 'posted'
    join docs d on d.id = r.purchase_invoice_document_id
    group by r.purchase_invoice_document_id
  ),
  refunded_totals as (
    select r.agg_invoice_id, coalesce(sum(r.refunded_amount), 0) as refunded_amount
    from refunded r group by r.agg_invoice_id
  )
  select
    d.id,
    d.document_type,
    d.party_id,
    d.document_date,
    d.due_date,
    coalesce(nullif(d.exchange_rate, 0), 1),
    greatest(coalesce(lt.subtotal, 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0),
    greatest(
      greatest(coalesce(lt.subtotal, 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0)
      - coalesce(p.paid_amount, 0)
      - coalesce(rt.returned_amount, 0)
      + coalesce(rf.refunded_amount, 0),
      0),
    coalesce(p.paid_amount, 0),
    coalesce(rt.returned_amount, 0),
    coalesce(rf.refunded_amount, 0),
    d.document_number,
    d.currency_code::text
  from docs d
  left join line_totals lt on lt.document_id = d.id
  left join paid p on p.invoice_document_id = d.id
  left join returned_totals rt on rt.agg_invoice_id = d.id
  left join refunded_totals rf on rf.agg_invoice_id = d.id
  order by d.document_date desc;
end;
$function$;

revoke all on function public.dashboard_invoice_outstanding(uuid,date) from public, anon;
grant execute on function public.dashboard_invoice_outstanding(uuid,date) to authenticated;

comment on function public.dashboard_invoice_outstanding(uuid,date) is
'Per-invoice net total (sum(line_total) - header_discount + tax_amount) and outstanding remaining: posted allocations of the matching cash type, posted returns only, plus posted return refunds tied to posted returns. Unified definition shared with invoice_settlement_status and the treasury allocation validator (20261214120000).';

-- ---------------------------------------------------------------------------
-- invoice_settlement_status: same unified remaining definition as
-- dashboard_invoice_outstanding. Changes from 20261212150000: tax_amount in
-- the invoice total and posted-refund add-back (the treasury picker
-- already re-added refunds client-side; registers now agree with it).
-- Column list/order unchanged. The journal-linked visibility guard is kept:
-- this view is the settlement-eligibility surface for treasury/registers.
-- ---------------------------------------------------------------------------
create or replace view public.invoice_settlement_status as
select
  d.id as invoice_document_id,
  d.organization_id,
  d.branch_id,
  d.document_type,
  d.party_id,
  d.currency_code,
  d.document_date,
  d.due_date,
  coalesce(lines.invoice_total, 0)::numeric(20,4) as invoice_total,
  least(
    coalesce(payments.paid_amount, 0),
    greatest(coalesce(lines.invoice_total, 0) - coalesce(returns.returned_amount, 0) + coalesce(refunds.refunded_amount, 0), 0)
  )::numeric(20,4) as paid_amount,
  least(coalesce(returns.returned_amount, 0), coalesce(lines.invoice_total, 0))::numeric(20,4) as returned_amount,
  greatest(
    coalesce(lines.invoice_total, 0)
    - coalesce(payments.paid_amount, 0)
    - coalesce(returns.returned_amount, 0)
    + coalesce(refunds.refunded_amount, 0),
    0
  )::numeric(20,4) as outstanding_amount,
  case
    when coalesce(lines.invoice_total, 0) <= (coalesce(payments.paid_amount, 0) + coalesce(returns.returned_amount, 0) - coalesce(refunds.refunded_amount, 0) + 0.005) then 'settled'
    when coalesce(payments.paid_amount, 0) > 0 or coalesce(returns.returned_amount, 0) > 0 then 'partial'
    else 'unpaid'
  end as payment_status
from public.documents d
left join lateral (
  select greatest(
    coalesce(sum(dl.line_total), 0)
    - coalesce(d.header_discount_amount, 0)
    + coalesce(d.tax_amount, 0),
    0
  ) as invoice_total
  from public.document_lines dl
  where dl.document_id = d.id
) lines on true
left join lateral (
  select private.invoice_paid_amount(d.id) as paid_amount
) payments on true
left join lateral (
  select
    case
      when d.document_type = 'sales_invoice' then coalesce((
        select sum(r.total_amount)
        from public.sales_returns r
        where r.sales_invoice_document_id = d.id and r.status = 'posted'
      ), 0)
      else coalesce((
        select sum(r.total_amount)
        from public.purchase_returns r
        where r.purchase_invoice_document_id = d.id and r.status = 'posted'
      ), 0)
    end as returned_amount
) returns on true
left join lateral (
  select
    case
      when d.document_type = 'sales_invoice' then coalesce((
        select sum(a.allocated_amount)
        from public.cash_document_return_allocations a
        join public.cash_documents cd
          on cd.id = a.cash_document_id and cd.status = 'posted' and cd.document_type = 'customer_refund'
        join public.sales_returns r
          on r.id = a.sales_return_id and r.status = 'posted'
        where r.sales_invoice_document_id = d.id
      ), 0)
      else coalesce((
        select sum(a.allocated_amount)
        from public.cash_document_return_allocations a
        join public.cash_documents cd
          on cd.id = a.cash_document_id and cd.status = 'posted' and cd.document_type = 'supplier_refund'
        join public.purchase_returns r
          on r.id = a.purchase_return_id and r.status = 'posted'
        where r.purchase_invoice_document_id = d.id
      ), 0)
    end as refunded_amount
) refunds on true
where d.status = 'posted'
  and d.document_type in ('sales_invoice', 'purchase_invoice')
  and (
    d.document_type = 'sales_invoice'
      and exists (
        select 1 from public.sales_invoices si
        where si.document_id = d.id and si.journal_id is not null
      )
      and private.has_any_permission(array['sales.view','sales.create','sales.post'], d.branch_id)
    or d.document_type = 'purchase_invoice'
      and exists (
        select 1 from public.purchase_invoices pi
        where pi.document_id = d.id and pi.journal_id is not null
      )
      and private.has_any_permission(array['purchases.view','purchases.create','purchases.post'], d.branch_id)
  );

-- ---------------------------------------------------------------------------
-- create_cash_document_draft_impl: body copied from
-- 20261213144000_party_settlement_cash_vouchers.sql with the draft-time
-- outstanding check unified to the validator formula: net total
-- (lines - header discount + tax) - reserved allocations (draft /
-- approved / posted of other vouchers) - POSTED returns + refund
-- settlements, plus an exchange-rate match check. Previously the gross
-- line sum was compared, overstating room on discounted/returned invoices.
-- ---------------------------------------------------------------------------
create or replace function private.create_cash_document_draft_impl(p_organization_id uuid, p_branch_id uuid, p_document_type text, p_document_number text, p_document_date date, p_party_id uuid, p_payment_method text, p_cash_box_id uuid, p_bank_account_id uuid, p_currency_code text, p_exchange_rate numeric, p_amount numeric, p_reference_number text, p_notes text, p_allocations jsonb)
 returns uuid
 language plpgsql
 security definer
 set search_path = ''
as $function$
declare v_party public.parties%rowtype;v_id uuid;v_account_currency text;v_allocation jsonb;v_invoice public.documents%rowtype;
 v_invoice_total numeric;v_paid numeric;v_return_total numeric:=0;v_refund_total numeric:=0;v_allocated numeric:=0;v_expected_type text;v_party_settlement boolean:=false;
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
  v_allocated:=v_allocated+(v_allocation->>'allocated_amount')::numeric;
  if (v_allocation->>'allocated_amount')::numeric>greatest(0,v_invoice_total-v_paid-v_return_total+v_refund_total)+0.005 then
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

-- ---------------------------------------------------------------------------
-- post_cash_document_impl: body copied from
-- 20261213144000_party_settlement_cash_vouchers.sql with two fixes:
--   1) allocation re-validation at posting time
--      (validate_cash_document_allocations_with_gl_impl), so a return or
--      settlement posted between approval and posting cannot slip through;
--   2) refund control directions corrected: customer_refund DEBITS 1200
--      (money returned to the customer reinstates the receivable) and
--      supplier_refund CREDITS 2100 (money collected from the supplier
--      reduces the payable). The tender (cash/bank) side was already
--      correct. No posted refund vouchers exist in QA at migration time,
--      so no historical journal needs reversing for this fix.
-- ---------------------------------------------------------------------------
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
 perform private.validate_cash_document_allocations_with_gl_impl(v_doc.id);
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
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.posted','cash_documents',v_doc.id,
  jsonb_build_object('status','approved'),jsonb_build_object('status','posted','journal_id',v_journal,'base_amount',v_base_amount));
 return v_journal;
end;$function$;
