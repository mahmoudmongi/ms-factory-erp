-- Let a party receipt/payment settle fewer invoices than its face value.
-- FIFO matching already stops at the open invoices and reports the remainder as
-- an advance, but approval demanded allocations = amount, so an over-payment
-- could never be approved or posted: the voucher stayed a draft with no journal
-- and nothing reached the supplier/customer account or the wallet.
-- The posting itself already credits/debits the whole amount on the control
-- account with the party, so a partial allocation is safe; over-allocation and
-- the strict refund rule are still enforced.

CREATE OR REPLACE FUNCTION private.validate_cash_document_allocations_impl(p_cash_document_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  -- A receipt/payment may settle only part of its value: the rest stays an
  -- unallocated advance on the party control account (the posting writes the
  -- whole amount to 1200/2100 with the party). Allocating MORE than the voucher
  -- is still refused, and refunds keep the strict equality rule because their
  -- allocations must be backed by credit notes.
  if v_doc.document_type in ('receipt','payment') then
   if v_sum<=0 then
    raise exception 'Voucher allocations must be positive' using errcode='23514';
   end if;
   if round(v_sum,2)>round(v_doc.amount,2)+0.005 then
    raise exception 'Voucher allocations exceed the voucher amount (allocated %)',round(v_sum,2) using errcode='23514';
   end if;
  elsif round(v_sum,2)<>round(v_doc.amount,2) or v_sum<=0 then
   raise exception 'Voucher allocations do not equal voucher amount' using errcode='23514';
  end if;
 end
$function$;

revoke all on function private.validate_cash_document_allocations_impl(uuid) from public, anon;
grant execute on function private.validate_cash_document_allocations_impl(uuid) to authenticated;
