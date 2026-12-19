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
revoke all on function private.create_manual_journal_draft_impl(uuid,uuid,text,date,text,jsonb) from public, anon;
grant execute on function private.create_manual_journal_draft_impl(uuid,uuid,text,date,text,jsonb) to authenticated, service_role;
revoke all on function private.create_journal_draft_impl(uuid,uuid,text,date,text,jsonb) from public, anon;
grant execute on function private.create_journal_draft_impl(uuid,uuid,text,date,text,jsonb) to authenticated, service_role;

revoke all on function private.edit_draft_purchase_return_impl(uuid,date,text,text,jsonb) from public, anon;
grant execute on function private.edit_draft_purchase_return_impl(uuid,date,text,text,jsonb) to authenticated, service_role;
revoke all on function private.edit_draft_sales_return_impl(uuid,date,text,text,jsonb) from public, anon;
grant execute on function private.edit_draft_sales_return_impl(uuid,date,text,text,jsonb) to authenticated, service_role;

revoke all on function private.update_draft_invoice_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text) from public, anon;
grant execute on function private.update_draft_invoice_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text) to authenticated, service_role;
revoke all on function private.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric) from public, anon;
grant execute on function private.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric) to authenticated, service_role;

revoke all on function private.update_draft_trade_document_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) from public, anon;
grant execute on function private.update_draft_trade_document_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) to authenticated, service_role;
revoke all on function private.update_draft_trade_document_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric) from public, anon;
grant execute on function private.update_draft_trade_document_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric) to authenticated, service_role;

revoke all on function public.create_journal_draft(uuid,uuid,text,date,text,jsonb) from public, anon;
grant execute on function public.create_journal_draft(uuid,uuid,text,date,text,jsonb) to authenticated, service_role;
revoke all on function public.edit_draft_purchase_return(uuid,date,text,text,jsonb) from public, anon;
grant execute on function public.edit_draft_purchase_return(uuid,date,text,text,jsonb) to authenticated, service_role;
revoke all on function public.edit_draft_sales_return(uuid,date,text,text,jsonb) from public, anon;
grant execute on function public.edit_draft_sales_return(uuid,date,text,text,jsonb) to authenticated, service_role;
revoke all on function public.update_draft_invoice_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text) from public, anon;
grant execute on function public.update_draft_invoice_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text) to authenticated, service_role;
revoke all on function public.update_draft_trade_document_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) from public, anon;
grant execute on function public.update_draft_trade_document_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text) to authenticated, service_role;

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
