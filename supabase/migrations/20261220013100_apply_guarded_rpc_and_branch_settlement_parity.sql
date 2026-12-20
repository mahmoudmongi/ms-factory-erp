-- Forward-only parity migration: install Test-reviewed guarded helpers and invoker wrappers.
-- No data rows, balances, journals, or stock are modified.
CREATE OR REPLACE FUNCTION private.create_expense_voucher_draft_impl(p_organization_id uuid, p_branch_id uuid, p_document_type text, p_document_number text, p_document_date date, p_payment_method text, p_cash_box_id uuid, p_bank_account_id uuid, p_currency_code text, p_exchange_rate numeric, p_amount numeric, p_reference_number text, p_notes text, p_account_allocations jsonb, p_production_order_id uuid DEFAULT NULL::uuid, p_subcontract_job_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

CREATE OR REPLACE FUNCTION private.invoice_manual_settlement_pool(p_branch_id uuid, p_party_id uuid, p_account_code text)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_org_id uuid; v_pool numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_branch_id is null or p_party_id is null or p_account_code not in ('1200','2100') then
    raise exception 'Invalid branch, party or control account for manual settlement' using errcode='22023';
  end if;
  select b.organization_id into v_org_id
  from public.branches b
  where b.id=p_branch_id;
  if not found then raise exception 'Branch not found' using errcode='P0002'; end if;
  if not exists(
    select 1 from public.parties p
    where p.id=p_party_id and p.organization_id=v_org_id
      and (
        (p_account_code='1200' and p.party_kind in ('customer','both'))
        or
        (p_account_code='2100' and p.party_kind in ('supplier','both','subcontractor'))
      )
  ) then
    return 0;
  end if;
  if p_account_code='1200' then
    if not private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id) then
      raise exception 'Sales invoice settlement permission required' using errcode='42501';
    end if;
  else
    if not private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id) then
      raise exception 'Purchase invoice settlement permission required' using errcode='42501';
    end if;
  end if;
  select greatest(case p_account_code
    when '1200' then coalesce(sum(coalesce(jl.credit,0)-coalesce(jl.debit,0)),0)
    when '2100' then coalesce(sum(coalesce(jl.debit,0)-coalesce(jl.credit,0)),0)
    else 0 end,0)
  into v_pool
  from public.journal_lines jl
  join public.journals j on j.id=jl.journal_id
    and j.status='posted' and j.branch_id=p_branch_id and j.organization_id=v_org_id
  where jl.party_id=p_party_id and jl.account_code=p_account_code
    and not exists(select 1 from public.sales_invoices si where si.journal_id=j.id)
    and not exists(select 1 from public.purchase_invoices pi where pi.journal_id=j.id)
    and not exists(select 1 from public.cash_documents cd where cd.journal_id=j.id and cd.organization_id=j.organization_id)
    and not exists(select 1 from public.sales_returns sr where sr.journal_id=j.id and sr.organization_id=j.organization_id)
    and not exists(select 1 from public.purchase_returns pr where pr.journal_id=j.id and pr.organization_id=j.organization_id);
  return coalesce(v_pool,0);
end;
$function$;

CREATE OR REPLACE FUNCTION private.invoice_paid_amount(p_invoice_document_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_invoice public.documents%rowtype; v_paid numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_invoice from public.documents
  where id=p_invoice_document_id and document_type in ('sales_invoice','purchase_invoice') and status='posted';
  if not found then return 0; end if;
  if v_invoice.document_type='sales_invoice' then
    if not private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],v_invoice.branch_id) then
      raise exception 'You do not have permission to view this invoice settlement' using errcode='42501';
    end if;
    select coalesce(sum(a.allocated_amount),0) into v_paid
    from public.cash_document_allocations a
    join public.cash_documents cd on cd.id=a.cash_document_id
      and cd.status='posted' and cd.document_type='receipt'
      and cd.branch_id=v_invoice.branch_id and cd.organization_id=v_invoice.organization_id
    where a.invoice_document_id=p_invoice_document_id;
  else
    if not private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],v_invoice.branch_id) then
      raise exception 'You do not have permission to view this invoice settlement' using errcode='42501';
    end if;
    select coalesce(sum(a.allocated_amount),0) into v_paid
    from public.cash_document_allocations a
    join public.cash_documents cd on cd.id=a.cash_document_id
      and cd.status='posted' and cd.document_type='payment'
      and cd.branch_id=v_invoice.branch_id and cd.organization_id=v_invoice.organization_id
    where a.invoice_document_id=p_invoice_document_id;
  end if;
  return coalesce(v_paid,0);
end;
$function$;

CREATE OR REPLACE FUNCTION private.invoice_refunded_amount(p_invoice_document_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_invoice public.documents%rowtype; v_amount numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_invoice from public.documents
  where id=p_invoice_document_id and document_type in ('sales_invoice','purchase_invoice') and status='posted';
  if not found then return 0; end if;
  if v_invoice.document_type='sales_invoice' then
    if not private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],v_invoice.branch_id) then
      raise exception 'You do not have permission to view this invoice settlement' using errcode='42501';
    end if;
    select coalesce(sum(a.allocated_amount),0) into v_amount
    from public.cash_document_return_allocations a
    join public.cash_documents cd on cd.id=a.cash_document_id
      and cd.status='posted' and cd.document_type='customer_refund'
      and cd.branch_id=v_invoice.branch_id and cd.organization_id=v_invoice.organization_id
    join public.sales_returns r on r.id=a.sales_return_id
      and r.status='posted' and r.branch_id=v_invoice.branch_id and r.organization_id=v_invoice.organization_id
      and r.sales_invoice_document_id=p_invoice_document_id;
  else
    if not private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],v_invoice.branch_id) then
      raise exception 'You do not have permission to view this invoice settlement' using errcode='42501';
    end if;
    select coalesce(sum(a.allocated_amount),0) into v_amount
    from public.cash_document_return_allocations a
    join public.cash_documents cd on cd.id=a.cash_document_id
      and cd.status='posted' and cd.document_type='supplier_refund'
      and cd.branch_id=v_invoice.branch_id and cd.organization_id=v_invoice.organization_id
    join public.purchase_returns r on r.id=a.purchase_return_id
      and r.status='posted' and r.branch_id=v_invoice.branch_id and r.organization_id=v_invoice.organization_id
      and r.purchase_invoice_document_id=p_invoice_document_id;
  end if;
  return coalesce(v_amount,0);
end;
$function$;

CREATE OR REPLACE FUNCTION private.invoice_returned_amount(p_invoice_document_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_invoice public.documents%rowtype; v_amount numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_invoice from public.documents
  where id=p_invoice_document_id and document_type in ('sales_invoice','purchase_invoice') and status='posted';
  if not found then return 0; end if;
  if v_invoice.document_type='sales_invoice' then
    if not private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],v_invoice.branch_id) then
      raise exception 'You do not have permission to view this invoice settlement' using errcode='42501';
    end if;
    select coalesce(sum(r.total_amount),0) into v_amount
    from public.sales_returns r
    where r.sales_invoice_document_id=p_invoice_document_id
      and r.branch_id=v_invoice.branch_id and r.organization_id=v_invoice.organization_id and r.status='posted';
  else
    if not private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],v_invoice.branch_id) then
      raise exception 'You do not have permission to view this invoice settlement' using errcode='42501';
    end if;
    select coalesce(sum(r.total_amount),0) into v_amount
    from public.purchase_returns r
    where r.purchase_invoice_document_id=p_invoice_document_id
      and r.branch_id=v_invoice.branch_id and r.organization_id=v_invoice.organization_id and r.status='posted';
  end if;
  return coalesce(v_amount,0);
end;
$function$;

CREATE OR REPLACE FUNCTION private.update_draft_invoice_line_with_reason_impl(p_invoice_id uuid, p_line_id uuid, p_product_id uuid, p_variant_id uuid, p_quantity numeric, p_unit_price numeric, p_discount_amount numeric, p_unit_code text, p_conversion_to_base numeric, p_received_quantity numeric, p_accepted_quantity numeric, p_rejected_quantity numeric, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_doc public.documents%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_before jsonb;
  v_after jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if v_reason = '' or length(v_reason) > 500 then
    raise exception 'A reason of at most 500 characters is required' using errcode = '22023';
  end if;

  select * into v_doc from public.documents where id = p_invoice_id for share;
  if not found or v_doc.document_type not in ('purchase_invoice','sales_invoice') then
    raise exception 'Invoice not found' using errcode = 'P0002';
  end if;
  if v_doc.document_type = 'purchase_invoice'
     and not private.has_permission('purchases.create', v_doc.branch_id) then
    raise exception 'Missing purchases.create permission' using errcode = '42501';
  end if;
  if v_doc.document_type = 'sales_invoice'
     and not private.has_permission('sales.create', v_doc.branch_id) then
    raise exception 'Missing sales.create permission' using errcode = '42501';
  end if;

  select to_jsonb(l) into v_before
  from public.document_lines l
  where l.id = p_line_id and l.document_id = p_invoice_id;
  if v_before is null then
    raise exception 'Invoice line not found' using errcode = 'P0002';
  end if;

  perform private.update_draft_invoice_line(
    p_invoice_id, p_line_id, p_product_id, p_variant_id, p_quantity, p_unit_price, p_discount_amount,
    p_unit_code, p_conversion_to_base, p_received_quantity, p_accepted_quantity, p_rejected_quantity
  );

  select to_jsonb(l) into v_after from public.document_lines l where l.id = p_line_id;
  insert into public.audit_log(
    organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    v_doc.organization_id, v_doc.branch_id, auth.uid(), 'invoice.line_edited',
    'document_lines', p_line_id, v_before, v_after || jsonb_build_object('reason', v_reason)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.update_draft_trade_document_line_with_reason_impl(p_document_id uuid, p_line_id uuid, p_product_id uuid, p_variant_id uuid, p_quantity numeric, p_unit_price numeric, p_discount_amount numeric, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_doc public.documents%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_before jsonb;
  v_after jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if v_reason = '' or length(v_reason) > 500 then
    raise exception 'A reason of at most 500 characters is required' using errcode = '22023';
  end if;

  select * into v_doc from public.documents where id = p_document_id for share;
  if not found or v_doc.document_type not in ('sales_order','purchase_order') then
    raise exception 'Trade order not found' using errcode = 'P0002';
  end if;
  if v_doc.document_type = 'purchase_order'
     and not private.has_permission('purchases.create', v_doc.branch_id) then
    raise exception 'Missing purchases.create permission' using errcode = '42501';
  end if;
  if v_doc.document_type = 'sales_order'
     and not private.has_permission('sales.create', v_doc.branch_id) then
    raise exception 'Missing sales.create permission' using errcode = '42501';
  end if;

  select to_jsonb(l) into v_before
  from public.document_lines l
  where l.id = p_line_id and l.document_id = p_document_id;
  if v_before is null then
    raise exception 'Trade order line not found' using errcode = 'P0002';
  end if;

  perform private.update_draft_trade_document_line(
    p_document_id, p_line_id, p_product_id, p_variant_id, p_quantity, p_unit_price, p_discount_amount
  );

  select to_jsonb(l) into v_after from public.document_lines l where l.id = p_line_id;
  insert into public.audit_log(
    organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    v_doc.organization_id, v_doc.branch_id, auth.uid(), 'trade_order.line_edited',
    'document_lines', p_line_id, v_before, v_after || jsonb_build_object('reason', v_reason)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_expense_voucher_draft(p_organization_id uuid, p_branch_id uuid, p_document_type text, p_document_number text, p_document_date date, p_payment_method text, p_cash_box_id uuid, p_bank_account_id uuid, p_currency_code text, p_exchange_rate numeric, p_amount numeric, p_reference_number text, p_notes text, p_account_allocations jsonb, p_production_order_id uuid DEFAULT NULL::uuid, p_subcontract_job_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  return private.create_expense_voucher_draft_impl(
    p_organization_id, p_branch_id, p_document_type, p_document_number,
    p_document_date, p_payment_method, p_cash_box_id, p_bank_account_id,
    p_currency_code, p_exchange_rate, p_amount, p_reference_number, p_notes,
    p_account_allocations, p_production_order_id, p_subcontract_job_id
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.invoice_settlement_for_branch(p_branch_id uuid, p_party_id uuid DEFAULT NULL::uuid, p_invoice_ids uuid[] DEFAULT NULL::uuid[], p_open_only boolean DEFAULT false, p_limit integer DEFAULT NULL::integer, p_offset integer DEFAULT 0)
 RETURNS TABLE(invoice_document_id uuid, organization_id uuid, branch_id uuid, document_type text, party_id uuid, currency_code text, document_date date, due_date date, invoice_total numeric, paid_amount numeric, returned_amount numeric, outstanding_amount numeric, payment_status text, journal_settled_amount numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','treasury.view','treasury.manage','dashboard.view','reports.view','accounting.view'], p_branch_id) then
    raise exception 'Invoice settlement permission required' using errcode = '42501';
  end if;

  return query
  with scoped_parties as (
    select distinct d0.party_id as party_id
    from public.documents d0
    where p_invoice_ids is not null
      and d0.id = any (p_invoice_ids)
      and d0.branch_id = p_branch_id
      and d0.party_id is not null
  ),
  all_docs as (
    select d.*
    from public.documents d
    where d.status = 'posted'
      and d.document_type in ('sales_invoice', 'purchase_invoice')
      and d.branch_id = p_branch_id
      and (
        (d.document_type='sales_invoice' and private.has_any_permission(array['sales.view','sales.create','sales.post'],d.branch_id))
        or
        (d.document_type='purchase_invoice' and private.has_any_permission(array['purchases.view','purchases.create','purchases.post'],d.branch_id))
      )
      and (p_party_id is null or d.party_id = p_party_id)
      and (p_invoice_ids is null or d.party_id in (select sp.party_id from scoped_parties sp))
  ),
  line_totals as (
    select dl.document_id, coalesce(sum(dl.line_total), 0) as subtotal
    from public.document_lines dl
    join all_docs d on d.id = dl.document_id
    group by dl.document_id
  ),
  voucher_paid as (
    select d.id as invoice_document_id, private.invoice_paid_amount(d.id) as paid_amount
    from all_docs d
  ),
  returned_agg as (
    select d.id as agg_invoice_id, private.invoice_returned_amount(d.id) as returned_amount
    from all_docs d
  ),
  returned_totals as (
    select agg_invoice_id, coalesce(sum(returned_amount), 0) as returned_amount
    from returned_agg group by agg_invoice_id
  ),
  refunded_agg as (
    select d.id as agg_invoice_id, private.invoice_refunded_amount(d.id) as refunded_amount
    from all_docs d
  ),
  refunded_totals as (
    select agg_invoice_id, coalesce(sum(refunded_amount), 0) as refunded_amount
    from refunded_agg group by agg_invoice_id
  ),
  base_calc as (
    select d.id, d.organization_id, d.branch_id, d.document_type, d.party_id,
           d.currency_code, d.document_date, d.due_date,
           coalesce(nullif(d.exchange_rate, 0), 1) as rate,
           greatest(coalesce(lt.subtotal, 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0) as net_ccy,
           coalesce(vp.paid_amount, 0) as voucher_paid_ccy,
           coalesce(rt.returned_amount, 0) as returned_ccy,
           coalesce(rf.refunded_amount, 0) as refunded_ccy
    from all_docs d
    left join line_totals lt on lt.document_id = d.id
    left join voucher_paid vp on vp.invoice_document_id = d.id
    left join returned_totals rt on rt.agg_invoice_id = d.id
    left join refunded_totals rf on rf.agg_invoice_id = d.id
  ),
  with_before_manual as (
    select *,
           greatest(net_ccy - voucher_paid_ccy - returned_ccy + refunded_ccy, 0) as rem_before_ccy,
           greatest(net_ccy - voucher_paid_ccy - returned_ccy + refunded_ccy, 0)
             * coalesce(nullif(rate, 0), 1) as rem_before_base
    from base_calc
  ),
  manual_pool_keys as (
    select distinct d.branch_id, d.party_id,
      case when d.document_type='sales_invoice' then '1200' else '2100' end as account_code
    from with_before_manual d
  ),
  manual_pools as (
    select k.branch_id, k.party_id, k.account_code,
      private.invoice_manual_settlement_pool(k.branch_id,k.party_id,k.account_code) as pool_base
    from manual_pool_keys k
  ),
  fifo as (
    select b.*,
           coalesce(m.pool_base, 0) as pool_base,
           coalesce(sum(b.rem_before_base) over (
             partition by b.branch_id, b.party_id, b.document_type
             order by b.document_date asc, b.id asc
             rows between unbounded preceding and 1 preceding), 0) as cum_before_base
    from with_before_manual b
    left join manual_pools m
      on m.branch_id = b.branch_id
     and m.party_id = b.party_id
     and m.account_code = case when b.document_type = 'sales_invoice' then '1200' else '2100' end
  ),
  allocated as (
    select *,
           least(greatest(pool_base - cum_before_base, 0), rem_before_base) as manual_alloc_base
    from fifo
  ),
  settled as (
    select
      a.id as invoice_document_id,
      a.organization_id,
      a.branch_id,
      a.document_type::text,
      a.party_id,
      a.currency_code::text,
      a.document_date,
      a.due_date,
      a.net_ccy::numeric(20,4) as invoice_total,
      least(
        a.voucher_paid_ccy + a.manual_alloc_base / a.rate,
        greatest(a.net_ccy - a.returned_ccy + a.refunded_ccy, 0)
      )::numeric(20,4) as paid_amount,
      least(a.returned_ccy, a.net_ccy)::numeric(20,4) as returned_amount,
      greatest(
        a.net_ccy
        - (a.voucher_paid_ccy + a.manual_alloc_base / a.rate)
        - a.returned_ccy
        + a.refunded_ccy,
        0
      )::numeric(20,4) as outstanding_amount,
      case
        when a.net_ccy <= ((a.voucher_paid_ccy + a.manual_alloc_base / a.rate) + a.returned_ccy - a.refunded_ccy + 0.005) then 'settled'
        when (a.voucher_paid_ccy + a.manual_alloc_base / a.rate) > 0 or a.returned_ccy > 0 then 'partial'
        else 'unpaid'
      end as payment_status,
      (a.manual_alloc_base / a.rate)::numeric(20,4) as journal_settled_amount
    from allocated a
    where (
        a.document_type = 'sales_invoice'
          and exists (
            select 1 from public.sales_invoices si
            where si.document_id = a.id and si.journal_id is not null
          )
          and private.has_any_permission(array['sales.view','sales.create','sales.post'], a.branch_id)
        or a.document_type = 'purchase_invoice'
          and exists (
            select 1 from public.purchase_invoices pi
            where pi.document_id = a.id and pi.journal_id is not null
          )
          and private.has_any_permission(array['purchases.view','purchases.create','purchases.post'], a.branch_id)
      )
  )
  select s.*
  from settled s
  where (p_invoice_ids is null or s.invoice_document_id = any (p_invoice_ids))
    and (coalesce(p_open_only, false) = false
         or s.outstanding_amount > 0.005
         or s.returned_amount > 0.005)
  order by s.document_date desc, s.invoice_document_id asc
  offset coalesce(p_offset, 0)
  limit p_limit;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_draft_invoice_line_with_reason(p_invoice_id uuid, p_line_id uuid, p_product_id uuid, p_variant_id uuid, p_quantity numeric, p_unit_price numeric, p_discount_amount numeric, p_unit_code text, p_conversion_to_base numeric, p_received_quantity numeric, p_accepted_quantity numeric, p_rejected_quantity numeric, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform private.update_draft_invoice_line_with_reason_impl(
    p_invoice_id, p_line_id, p_product_id, p_variant_id, p_quantity, p_unit_price,
    p_discount_amount, p_unit_code, p_conversion_to_base, p_received_quantity,
    p_accepted_quantity, p_rejected_quantity, p_reason
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_draft_trade_document_line_with_reason(p_document_id uuid, p_line_id uuid, p_product_id uuid, p_variant_id uuid, p_quantity numeric, p_unit_price numeric, p_discount_amount numeric, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform private.update_draft_trade_document_line_with_reason_impl(
    p_document_id, p_line_id, p_product_id, p_variant_id,
    p_quantity, p_unit_price, p_discount_amount, p_reason
  );
end;
$function$;

REVOKE ALL ON FUNCTION private.create_expense_voucher_draft_impl(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb,uuid,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION private.create_expense_voucher_draft_impl(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb,uuid,uuid) TO authenticated;
REVOKE ALL ON FUNCTION private.update_draft_invoice_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION private.update_draft_invoice_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text) TO authenticated;
REVOKE ALL ON FUNCTION private.update_draft_trade_document_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION private.update_draft_trade_document_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) TO authenticated;
REVOKE ALL ON FUNCTION private.invoice_paid_amount(uuid), private.invoice_returned_amount(uuid), private.invoice_refunded_amount(uuid), private.invoice_manual_settlement_pool(uuid,uuid,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION private.invoice_paid_amount(uuid), private.invoice_returned_amount(uuid), private.invoice_refunded_amount(uuid), private.invoice_manual_settlement_pool(uuid,uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION public.create_expense_voucher_draft(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb,uuid,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_expense_voucher_draft(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb,uuid,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.invoice_settlement_for_branch(uuid,uuid,uuid[],boolean,integer,integer), public.update_draft_invoice_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text), public.update_draft_trade_document_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.invoice_settlement_for_branch(uuid,uuid,uuid[],boolean,integer,integer), public.update_draft_invoice_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text), public.update_draft_trade_document_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) TO authenticated;
