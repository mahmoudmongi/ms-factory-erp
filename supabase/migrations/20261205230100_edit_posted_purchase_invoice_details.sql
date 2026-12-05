-- Safe metadata-only edits for posted purchase invoices. Financial lines and
-- receipt valuation remain immutable until a full stock-cost roll-forward is supported.
create or replace function private.edit_posted_purchase_invoice_details_impl(
  p_invoice_id uuid,
  p_due_date date,
  p_notes text,
  p_reason text
) returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.purchase_invoices%rowtype;
  v_journal public.journals%rowtype;
  v_period_count integer;
  v_actor uuid := auth.uid();
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the posted invoice is required' using errcode = '22023';
  end if;
  select * into v_invoice
  from public.documents
  where id = p_invoice_id and document_type = 'purchase_invoice'
  for update;
  if not found or v_invoice.status <> 'posted' then
    raise exception 'Only posted purchase invoices can be edited' using errcode = '22023';
  end if;
  if not private.has_permission('purchases.post', v_invoice.branch_id)
     or not private.has_permission('accounting.journal.post', v_invoice.branch_id) then
    raise exception 'Purchase posting and journal posting permissions are required' using errcode = '42501';
  end if;
  if p_due_date is not null and p_due_date < v_invoice.document_date then
    raise exception 'Due date cannot be earlier than the invoice date' using errcode = '22023';
  end if;

  select * into v_meta
  from public.purchase_invoices
  where document_id = p_invoice_id
  for update;
  if not found or v_meta.journal_id is null then
    raise exception 'Posted purchase invoice journal link is missing' using errcode = '23514';
  end if;
  select * into v_journal
  from public.journals
  where id = v_meta.journal_id
  for update;
  if not found or v_journal.status <> 'posted' or v_journal.reversal_of is not null
     or exists (select 1 from public.journals where reversal_of = v_journal.id) then
    raise exception 'The original posted journal is missing, reversed or invalid' using errcode = '23514';
  end if;

  perform fp.id
  from public.financial_periods fp
  where fp.organization_id = v_invoice.organization_id
    and v_invoice.document_date between fp.start_date and fp.end_date
  for share;
  select count(*) into v_period_count
  from public.financial_periods fp
  where fp.organization_id = v_invoice.organization_id
    and v_invoice.document_date between fp.start_date and fp.end_date
    and fp.status = 'open';
  if v_period_count <> 1 then
    raise exception 'The invoice financial period must be open to edit a posted invoice' using errcode = '23514';
  end if;

  update public.documents
  set due_date = p_due_date,
      notes = nullif(trim(coalesce(p_notes, '')), '')
  where id = p_invoice_id;

  insert into public.audit_log(
    organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    v_invoice.organization_id, v_invoice.branch_id, v_actor,
    'purchase_invoice.details_edited_in_place', 'documents', p_invoice_id,
    jsonb_build_object(
      'reason', trim(p_reason), 'due_date', v_invoice.due_date,
      'notes', v_invoice.notes, 'journal_id', v_journal.id,
      'journal_number', v_journal.journal_number
    ),
    jsonb_build_object(
      'reason', trim(p_reason), 'due_date', p_due_date,
      'notes', nullif(trim(coalesce(p_notes, '')), ''),
      'journal_id', v_journal.id, 'journal_number', v_journal.journal_number,
      'journal_reversal_created', false
    )
  );
end;
$function$;

create or replace function public.edit_posted_purchase_invoice_details(
  p_invoice_id uuid,
  p_due_date date,
  p_notes text,
  p_reason text
) returns void
language sql
set search_path = public, private, pg_temp
as $function$
  select private.edit_posted_purchase_invoice_details_impl($1, $2, $3, $4);
$function$;

revoke all on function private.edit_posted_purchase_invoice_details_impl(uuid, date, text, text) from public, anon;
grant execute on function private.edit_posted_purchase_invoice_details_impl(uuid, date, text, text) to authenticated, service_role;
revoke all on function public.edit_posted_purchase_invoice_details(uuid, date, text, text) from public, anon;
grant execute on function public.edit_posted_purchase_invoice_details(uuid, date, text, text) to authenticated, service_role;
