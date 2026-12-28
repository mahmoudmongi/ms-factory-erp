-- Item 11 of the owner list: an edit that changes nothing financial (notes, due date)
-- must not post a reversal at all. Purchases already had that path
-- (edit_posted_purchase_invoice_details); sales only had the reversal path, which is
-- exactly how a notes-only edit produced the SA-0002 reversal. This mirrors the
-- purchase behaviour: update in place, record who/when/before/after in audit_log,
-- and create no journal.

create or replace function private.edit_posted_sales_invoice_details_impl(
  p_invoice_id uuid,
  p_due_date date,
  p_notes text,
  p_reason text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.documents%rowtype;
  v_meta public.sales_invoices%rowtype;
  v_journal public.journals%rowtype;
  v_actor uuid := auth.uid();
  v_notes text := nullif(trim(coalesce(p_notes, '')), '');
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the posted invoice is required' using errcode = '22023';
  end if;
  select * into v_invoice
  from public.documents
  where id = p_invoice_id and document_type = 'sales_invoice'
  for update;
  if not found or v_invoice.status <> 'posted' then
    raise exception 'Only posted sales invoices can be edited' using errcode = '22023';
  end if;
  if not private.has_permission('sales.post', v_invoice.branch_id)
     or not private.has_permission('accounting.journal.post', v_invoice.branch_id) then
    raise exception 'Sales posting and journal posting permissions are required' using errcode = '42501';
  end if;
  if p_due_date is not null and p_due_date < v_invoice.document_date then
    raise exception 'Due date cannot be earlier than the invoice date' using errcode = '22023';
  end if;
  select * into v_meta from public.sales_invoices where document_id = p_invoice_id for update;
  if not found or v_meta.journal_id is null then
    raise exception 'Posted sales invoice journal link is missing' using errcode = '23514';
  end if;
  select * into v_journal from public.journals where id = v_meta.journal_id;
  if not found or v_journal.status <> 'posted' then
    raise exception 'The posted journal of this invoice is missing' using errcode = '23514';
  end if;
  if v_notes is null and (p_due_date is null or p_due_date = v_invoice.due_date) then
    return;
  end if;

  update public.documents
  set due_date = coalesce(p_due_date, due_date),
      notes = v_notes
  where id = p_invoice_id;

  insert into public.audit_log(
    organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    v_invoice.organization_id, v_invoice.branch_id, v_actor,
    'sales_invoice.details_edited_in_place', 'documents', p_invoice_id,
    jsonb_build_object(
      'reason', trim(p_reason), 'due_date', v_invoice.due_date, 'notes', v_invoice.notes,
      'journal_id', v_journal.id, 'journal_number', v_journal.journal_number
    ),
    jsonb_build_object(
      'reason', trim(p_reason), 'due_date', coalesce(p_due_date, v_invoice.due_date), 'notes', v_notes,
      'journal_id', v_journal.id, 'journal_number', v_journal.journal_number,
      'journal_reversal_created', false
    )
  );
end;
$$;

create or replace function public.edit_posted_sales_invoice_details(
  p_invoice_id uuid,
  p_due_date date,
  p_notes text,
  p_reason text
) returns void
language sql
security invoker
set search_path = ''
as $function$
  select private.edit_posted_sales_invoice_details_impl($1, $2, $3, $4);
$function$;

revoke all on function private.edit_posted_sales_invoice_details_impl(uuid, date, text, text) from public, anon;
revoke all on function public.edit_posted_sales_invoice_details(uuid, date, text, text) from public, anon;
grant execute on function private.edit_posted_sales_invoice_details_impl(uuid, date, text, text) to authenticated, service_role;
grant execute on function public.edit_posted_sales_invoice_details(uuid, date, text, text) to authenticated, service_role;

-- Belt and braces: a caller that passes only notes/dates to the reversal path
-- (no lines, no discount) is routed to the in-place path instead of posting a reversal.
create or replace function public.edit_posted_sales_invoice(
  p_invoice_id uuid,
  p_lines jsonb,
  p_reason text,
  p_header_discount numeric default null,
  p_document_date date default null,
  p_due_date date default null,
  p_notes text default null
) returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_lines is null and p_header_discount is null and p_document_date is null then
    perform private.edit_posted_sales_invoice_details_impl(p_invoice_id, p_due_date, p_notes, p_reason);
    return;
  end if;
  perform private.edit_posted_sales_invoice_impl(
    p_invoice_id, p_lines, p_reason, p_header_discount, p_document_date, p_due_date, p_notes
  );
end;
$$;

revoke all on function public.edit_posted_sales_invoice(uuid, jsonb, text, numeric, date, date, text) from public, anon;
grant execute on function public.edit_posted_sales_invoice(uuid, jsonb, text, numeric, date, date, text) to authenticated, service_role;
