-- Keep PostgREST-facing wrappers SECURITY INVOKER. Sensitive table writes
-- remain in narrowly scoped private SECURITY DEFINER implementations which
-- validate auth.uid(), branch permissions, document state and audit context.

create or replace function private.create_manual_journal_draft_impl(
  p_organization_id uuid,
  p_branch_id uuid,
  p_journal_number text,
  p_journal_date date,
  p_description text,
  p_lines jsonb
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  v_id := private.create_journal_draft_impl(
    p_organization_id, p_branch_id, p_journal_number, p_journal_date, p_description, p_lines
  );
  update public.journals set is_manual_entry = true where id = v_id;
  return v_id;
end;
$function$;

create or replace function public.create_journal_draft(
  p_organization_id uuid,
  p_branch_id uuid,
  p_journal_number text,
  p_journal_date date,
  p_description text,
  p_lines jsonb
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  return private.create_manual_journal_draft_impl(
    p_organization_id, p_branch_id, p_journal_number, p_journal_date, p_description, p_lines
  );
end;
$function$;

create or replace function public.edit_draft_purchase_return(
  p_return_id uuid, p_return_date date, p_reason text, p_notes text, p_lines jsonb
) returns void
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  perform private.edit_draft_purchase_return_impl(p_return_id, p_return_date, p_reason, p_notes, p_lines);
end;
$function$;

create or replace function public.edit_draft_sales_return(
  p_return_id uuid, p_return_date date, p_reason text, p_notes text, p_lines jsonb
) returns void
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  perform private.edit_draft_sales_return_impl(p_return_id, p_return_date, p_reason, p_notes, p_lines);
end;
$function$;

create or replace function private.update_draft_invoice_line_with_reason_impl(
  p_invoice_id uuid, p_line_id uuid, p_product_id uuid, p_variant_id uuid,
  p_quantity numeric, p_unit_price numeric, p_discount_amount numeric,
  p_unit_code text, p_conversion_to_base numeric,
  p_received_quantity numeric, p_accepted_quantity numeric, p_rejected_quantity numeric,
  p_reason text
) returns void
language plpgsql
security definer
set search_path = ''
as $function$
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

create or replace function public.update_draft_invoice_line_with_reason(
  p_invoice_id uuid, p_line_id uuid, p_product_id uuid, p_variant_id uuid,
  p_quantity numeric, p_unit_price numeric, p_discount_amount numeric,
  p_unit_code text, p_conversion_to_base numeric,
  p_received_quantity numeric, p_accepted_quantity numeric, p_rejected_quantity numeric,
  p_reason text
) returns void
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  perform private.update_draft_invoice_line_with_reason_impl(
    p_invoice_id, p_line_id, p_product_id, p_variant_id, p_quantity, p_unit_price,
    p_discount_amount, p_unit_code, p_conversion_to_base, p_received_quantity,
    p_accepted_quantity, p_rejected_quantity, p_reason
  );
end;
$function$;

create or replace function private.update_draft_trade_document_line_with_reason_impl(
  p_document_id uuid, p_line_id uuid, p_product_id uuid, p_variant_id uuid,
  p_quantity numeric, p_unit_price numeric, p_discount_amount numeric, p_reason text
) returns void
language plpgsql
security definer
set search_path = ''
as $function$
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

create or replace function public.update_draft_trade_document_line_with_reason(
  p_document_id uuid, p_line_id uuid, p_product_id uuid, p_variant_id uuid,
  p_quantity numeric, p_unit_price numeric, p_discount_amount numeric, p_reason text
) returns void
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  perform private.update_draft_trade_document_line_with_reason_impl(
    p_document_id, p_line_id, p_product_id, p_variant_id,
    p_quantity, p_unit_price, p_discount_amount, p_reason
  );
end;
$function$;

-- Private implementation entry points are callable only by authenticated
-- sessions (and the owning definer wrappers); anon/public cannot invoke them.
revoke all on function private.create_manual_journal_draft_impl(uuid,uuid,text,date,text,jsonb) from public, anon, service_role;
grant execute on function private.create_manual_journal_draft_impl(uuid,uuid,text,date,text,jsonb) to authenticated;
revoke all on function private.create_journal_draft_impl(uuid,uuid,text,date,text,jsonb) from public, anon, service_role;
grant execute on function private.create_journal_draft_impl(uuid,uuid,text,date,text,jsonb) to authenticated;

revoke all on function private.edit_draft_purchase_return_impl(uuid,date,text,text,jsonb) from public, anon, service_role;
grant execute on function private.edit_draft_purchase_return_impl(uuid,date,text,text,jsonb) to authenticated;
revoke all on function private.edit_draft_sales_return_impl(uuid,date,text,text,jsonb) from public, anon, service_role;
grant execute on function private.edit_draft_sales_return_impl(uuid,date,text,text,jsonb) to authenticated;

revoke all on function private.update_draft_invoice_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text) from public, anon, service_role;
grant execute on function private.update_draft_invoice_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text) to authenticated;
revoke all on function private.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric) from public, anon, service_role;
grant execute on function private.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric) to authenticated;

revoke all on function private.update_draft_trade_document_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) from public, anon, service_role;
grant execute on function private.update_draft_trade_document_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) to authenticated;
revoke all on function private.update_draft_trade_document_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric) from public, anon, service_role;
grant execute on function private.update_draft_trade_document_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric) to authenticated;

revoke all on function public.create_journal_draft(uuid,uuid,text,date,text,jsonb) from public, anon, service_role;
grant execute on function public.create_journal_draft(uuid,uuid,text,date,text,jsonb) to authenticated;
revoke all on function public.edit_draft_purchase_return(uuid,date,text,text,jsonb) from public, anon, service_role;
grant execute on function public.edit_draft_purchase_return(uuid,date,text,text,jsonb) to authenticated;
revoke all on function public.edit_draft_sales_return(uuid,date,text,text,jsonb) from public, anon, service_role;
grant execute on function public.edit_draft_sales_return(uuid,date,text,text,jsonb) to authenticated;
revoke all on function public.update_draft_invoice_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text) from public, anon, service_role;
grant execute on function public.update_draft_invoice_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text) to authenticated;
revoke all on function public.update_draft_trade_document_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) from public, anon, service_role;
grant execute on function public.update_draft_trade_document_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) to authenticated;

-- Harden the existing private implementations as well: all relation and
-- helper references in these bodies are schema-qualified.
alter function private.create_journal_draft_impl(uuid,uuid,text,date,text,jsonb) set search_path = '';
alter function private.edit_draft_purchase_return_impl(uuid,date,text,text,jsonb) set search_path = '';
alter function private.edit_draft_sales_return_impl(uuid,date,text,text,jsonb) set search_path = '';

-- Index the two import-cost foreign keys flagged by the Production Performance Advisor.
create index if not exists idx_manager_import_mfg_costs_production_cost_entry_id
  on private.manager_import_manufacturing_costs(production_cost_entry_id);
create index if not exists idx_manager_import_mfg_costs_subcontract_job_cost_id
  on private.manager_import_manufacturing_costs(subcontract_job_cost_id);

-- Move the final public SECURITY DEFINER voucher RPC behind an authenticated invoker wrapper.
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
security invoker
set search_path = ''
as $function$
begin
  return private.create_expense_voucher_draft_impl(
    p_organization_id, p_branch_id, p_document_type, p_document_number,
    p_document_date, p_payment_method, p_cash_box_id, p_bank_account_id,
    p_currency_code, p_exchange_rate, p_amount, p_reference_number, p_notes,
    p_account_allocations, p_production_order_id, p_subcontract_job_id
  );
end;
$function$;

alter function private.create_expense_voucher_draft_impl(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb,uuid,uuid) owner to postgres;
revoke all on function private.create_expense_voucher_draft_impl(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb,uuid,uuid) from public, anon, service_role;
grant execute on function private.create_expense_voucher_draft_impl(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb,uuid,uuid) to authenticated;
revoke all on function public.create_expense_voucher_draft(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb,uuid,uuid) from public, anon, service_role;
grant execute on function public.create_expense_voucher_draft(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb,uuid,uuid) to authenticated;
