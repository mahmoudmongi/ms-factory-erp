-- POSTED CASH VOUCHER / TRANSFER EDIT (2026-12-14, user request):
-- posted edit existed only for invoices; receipt/payment vouchers and
-- transfers could not be corrected at all. Both editors here follow the
-- invoice-editor pattern: the original journal stays untouched, a
-- reversal journal is posted on the (new) document date, the header is
-- corrected, and an adjusted journal is posted and linked. The adjusted
-- journal is built inline (not via the post RPCs) because journal
-- numbers are unique per branch and the post RPCs reuse the plain
-- JV-<number> form.
-- Cash voucher scope (mirrors the draft-header rules of
-- 20261210140000): party may change only in party-only mode (invoice
-- allocations pin the party; GL allocations pin the no-party mode);
-- treasury source may change only without tender rows (mixed sources
-- define the sources); amount resyncs a single tender / single
-- allocation and is refused for multi-row matches, which must be
-- re-matched on a draft instead. Payment method and currency stay fixed.
-- Transfers: date, source/destination accounts (types fixed), amount,
-- reference and notes are editable; the source-balance guard of the
-- transfer poster is re-applied against the reversed ledger.

create or replace function private.edit_posted_cash_document_impl(
  p_cash_document_id uuid, p_party_id uuid, p_cash_box_id uuid, p_bank_account_id uuid,
  p_document_date date, p_amount numeric, p_reference_number text, p_notes text, p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_doc public.cash_documents%rowtype;
  v_journal public.journals%rowtype;
  v_new_party uuid;
  v_new_cash uuid;
  v_new_bank uuid;
  v_new_date date;
  v_new_amount numeric;
  v_tender_count integer := 0;
  v_tender_sum numeric := 0;
  v_alloc_count integer := 0;
  v_alloc_sum numeric := 0;
  v_gl_count integer := 0;
  v_gl_sum numeric := 0;
  v_invoice public.documents%rowtype;
  v_invoice_total numeric;
  v_paid_others numeric;
  v_alloc_row public.cash_document_allocations%rowtype;
  v_period_count integer;
  v_reversal_id uuid;
  v_reversal_number text;
  v_adjusted_id uuid;
  v_adjusted_number text;
  v_gl_account uuid;
  v_control_account uuid;
  v_account_code text;
  v_base_amount numeric := 0;
  v_tender_base numeric;
  v_lines jsonb := '[]'::jsonb;
  v_tender record;
  v_account record;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the posted voucher is required' using errcode = '22023';
  end if;
  select * into v_doc from public.cash_documents where id = p_cash_document_id for update;
  if not found then raise exception 'Cash voucher not found' using errcode = 'P0002'; end if;
  if v_doc.status <> 'posted' then
    raise exception 'Only posted cash vouchers can be edited here; use the draft editor for drafts' using errcode = '22023';
  end if;
  if not private.has_permission('treasury.manage', v_doc.branch_id)
     or not private.has_permission('accounting.journal.create', v_doc.branch_id)
     or not private.has_permission('accounting.journal.post', v_doc.branch_id) then
    raise exception 'Treasury management and journal create/post permissions are required' using errcode = '42501';
  end if;
  if v_doc.journal_id is null then
    raise exception 'Posted voucher journal link is missing' using errcode = '23514';
  end if;
  select * into v_journal from public.journals where id = v_doc.journal_id for update;
  if not found or v_journal.status <> 'posted' or v_journal.reversal_of is not null then
    raise exception 'The original posted journal is missing or is not editable' using errcode = '23514';
  end if;
  if exists (select 1 from public.journals where reversal_of = v_journal.id) then
    raise exception 'A reversed journal cannot be edited' using errcode = '23514';
  end if;
  select count(*), coalesce(sum(amount), 0) into v_tender_count, v_tender_sum
  from public.cash_document_tenders where cash_document_id = v_doc.id;
  select count(*), coalesce(sum(allocated_amount), 0) into v_alloc_count, v_alloc_sum
  from public.cash_document_allocations where cash_document_id = v_doc.id;
  select count(*), coalesce(sum(allocated_amount), 0) into v_gl_count, v_gl_sum
  from public.cash_document_account_allocations where cash_document_id = v_doc.id;

  v_new_party := coalesce(p_party_id, v_doc.party_id);
  v_new_cash := coalesce(p_cash_box_id, v_doc.cash_box_id);
  v_new_bank := coalesce(p_bank_account_id, v_doc.bank_account_id);
  v_new_date := coalesce(p_document_date, v_doc.document_date);
  v_new_amount := coalesce(p_amount, v_doc.amount);
  if v_new_amount is null or v_new_amount <= 0 then
    raise exception 'Voucher amount must be greater than zero' using errcode = '22023';
  end if;

  if v_new_party is distinct from v_doc.party_id then
    if v_alloc_count > 0 then
      raise exception 'لا يمكن تغيير الطرف: هذا السند موزع على فواتير الطرف الحالي؛ عدّل توزيع السند على فاتورة الطرف الجديد أولاً' using errcode = 'P0001';
    end if;
    if v_gl_count > 0 then
      raise exception 'لا يمكن تغيير الطرف: هذا السند موزع على حسابات دفترية بلا طرف؛ غيّر طريقة التوزيع أولاً' using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.parties pt
      where pt.id = v_new_party and pt.organization_id = v_doc.organization_id and pt.is_active
        and case when v_doc.document_type in ('receipt', 'customer_refund')
                 then pt.party_kind in ('customer', 'both')
                 else pt.party_kind in ('supplier', 'both', 'subcontractor') end) then
      raise exception 'لا يمكن التعديل: الطرف الجديد غير موجود أو غير مفعّل أو لا يناسب نوع السند' using errcode = 'P0001';
    end if;
  end if;

  if v_tender_count > 0
     and (v_new_cash is distinct from v_doc.cash_box_id or v_new_bank is distinct from v_doc.bank_account_id) then
    raise exception 'لا يمكن تغيير مصدر السند: السند متعدد المصادر ومصادره معرفة في بنوده؛ عدّل المصادر من مسودة قبل الترحيل' using errcode = 'P0001';
  end if;
  if v_tender_count = 0 then
    if v_doc.payment_method = 'cash' then
      if v_new_cash is null or v_new_bank is not null then
        raise exception 'لا يمكن التعديل: سند نقدي يجب أن يرتبط بخزينة واحدة فقط' using errcode = 'P0001';
      end if;
      if not exists (select 1 from public.cash_boxes cb
        where cb.id = v_new_cash and cb.branch_id = v_doc.branch_id and cb.is_active
          and cb.currency_code = v_doc.currency_code) then
        raise exception 'لا يمكن التعديل: الخزينة المختارة غير مفعّلة في هذا الفرع أو عملتها مختلفة' using errcode = 'P0001';
      end if;
    else
      if v_new_bank is null or v_new_cash is not null then
        raise exception 'لا يمكن التعديل: السند البنكي يجب أن يرتبط بحساب بنكي واحد فقط' using errcode = 'P0001';
      end if;
      if not exists (select 1 from public.bank_accounts ba
        where ba.id = v_new_bank and ba.branch_id = v_doc.branch_id and ba.is_active
          and ba.currency_code = v_doc.currency_code) then
        raise exception 'لا يمكن التعديل: الحساب البنكي المختار غير مفعّل في هذا الفرع أو عملته مختلفة' using errcode = 'P0001';
      end if;
    end if;
  end if;

  if v_tender_count > 0 and round(v_tender_sum, 2) <> round(v_new_amount, 2) then
    if v_tender_count <> 1 then
      raise exception 'لا يمكن تغيير مبلغ سند متعدد المصادر؛ عدّل بنود المصادر أولاً' using errcode = 'P0001';
    end if;
  end if;
  if v_alloc_count > 0 and round(v_alloc_sum, 2) <> round(v_new_amount, 2) and v_alloc_count <> 1 then
    raise exception 'لا يمكن تغيير مبلغ سند موزع على أكثر من فاتورة؛ أعد توزيع السند أولاً' using errcode = 'P0001';
  end if;
  if v_gl_count > 0 and round(v_gl_sum, 2) <> round(v_new_amount, 2) and v_gl_count <> 1 then
    raise exception 'لا يمكن تغيير مبلغ سند موزع على أكثر من حساب؛ أعد توزيع السند أولاً' using errcode = 'P0001';
  end if;
  if v_alloc_count = 1 and round(v_alloc_sum, 2) <> round(v_new_amount, 2) then
    select * into v_alloc_row from public.cash_document_allocations
    where cash_document_id = v_doc.id for update;
    select * into v_invoice from public.documents d
    where d.id = v_alloc_row.invoice_document_id and d.organization_id = v_doc.organization_id
      and d.branch_id = v_doc.branch_id and d.party_id = v_new_party
      and d.status = 'posted' and d.currency_code = v_doc.currency_code for update;
    if not found then
      raise exception 'لا يمكن التعديل: الفاتورة المرتبطة بالسند غير مرحلة أو لا تتبع الطرف أو عملتها مختلفة' using errcode = 'P0001';
    end if;
    select coalesce(sum(dl.line_total), 0) - coalesce(v_invoice.header_discount_amount, 0)
      into v_invoice_total from public.document_lines dl where dl.document_id = v_invoice.id;
    select coalesce(sum(a.allocated_amount), 0) into v_paid_others
    from public.cash_document_allocations a
    join public.cash_documents cd on cd.id = a.cash_document_id
    where a.invoice_document_id = v_invoice.id and cd.status <> 'cancelled' and cd.id <> v_doc.id;
    if v_new_amount > v_invoice_total - v_paid_others + 0.005 then
      raise exception 'لا يمكن التعديل: المبلغ الجديد % يتجاوز المستحق المتبقي على الفاتورة المرتبطة %',
        v_new_amount, greatest(v_invoice_total - v_paid_others, 0) using errcode = 'P0001';
    end if;
  end if;

  perform fp.id from public.financial_periods fp
  where fp.organization_id = v_doc.organization_id
    and v_new_date between fp.start_date and fp.end_date for share;
  select count(*) into v_period_count
  from public.financial_periods fp
  where fp.organization_id = v_doc.organization_id
    and v_new_date between fp.start_date and fp.end_date and fp.status = 'open';
  if v_period_count <> 1 then
    raise exception 'لا يمكن التعديل: تاريخ السند المعدّل يجب أن يقع في فترة مالية مفتوحة واحدة' using errcode = 'P0001';
  end if;

  v_reversal_number := 'REV-' || to_char(v_new_date, 'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.journals(
    organization_id, branch_id, journal_number, journal_date, description,
    status, created_by, reversal_of
  ) values (
    v_doc.organization_id, v_doc.branch_id, v_reversal_number, v_new_date,
    'Reversal of ' || v_journal.journal_number || ' — ' || trim(p_reason),
    'draft', auth.uid(), v_journal.id
  ) returning id into v_reversal_id;
  insert into public.journal_lines(
    journal_id, account_code, account_id, cost_center_id, party_id, description,
    debit, credit, currency_code, exchange_rate
  )
  select v_reversal_id, ca.account_code, jl.account_id, jl.cost_center_id, jl.party_id,
         'Reversal: ' || coalesce(jl.description, v_journal.description, v_journal.journal_number),
         jl.credit, jl.debit, jl.currency_code, jl.exchange_rate
  from public.journal_lines jl
  join public.chart_of_accounts ca on ca.id = jl.account_id
  where jl.journal_id = v_journal.id and ca.organization_id = v_journal.organization_id;
  if (select count(*) from public.journal_lines where journal_id = v_reversal_id) < 2 then
    raise exception 'The original journal has no reversible lines' using errcode = '23514';
  end if;
  perform private.post_journal_impl(v_reversal_id);
  if v_tender_count = 1 and round(v_tender_sum, 2) <> round(v_new_amount, 2) then
    update public.cash_document_tenders set amount = v_new_amount where cash_document_id = v_doc.id;
  end if;
  if v_alloc_count = 1 and round(v_alloc_sum, 2) <> round(v_new_amount, 2) then
    update public.cash_document_allocations set allocated_amount = v_new_amount where cash_document_id = v_doc.id;
  end if;
  if v_gl_count = 1 and round(v_gl_sum, 2) <> round(v_new_amount, 2) then
    update public.cash_document_account_allocations set allocated_amount = v_new_amount where cash_document_id = v_doc.id;
  end if;

  update public.cash_documents
     set party_id = v_new_party,
         cash_box_id = v_new_cash,
         bank_account_id = v_new_bank,
         document_date = v_new_date,
         amount = v_new_amount,
         reference_number = case when p_reference_number is null then reference_number else nullif(trim(p_reference_number), '') end,
         notes = case when p_notes is null then notes else nullif(trim(p_notes), '') end
   where id = v_doc.id;

  perform private.validate_cash_document_allocations_with_gl_impl(v_doc.id);

  if v_gl_count = 0 then
    v_account_code := case when v_doc.document_type in ('receipt', 'customer_refund') then '1200' else '2100' end;
    select id into v_control_account from public.chart_of_accounts
    where organization_id = v_doc.organization_id and account_code = v_account_code and is_active and allow_posting;
    if v_control_account is null then
      raise exception 'لا يمكن التعديل: حساب التحكم % غير مهيأ في دليل الحسابات', v_account_code using errcode = 'P0001';
    end if;
  elsif v_doc.document_type not in ('receipt', 'payment') then
    raise exception 'General ledger allocations are supported only for receipts and payments' using errcode = '22023';
  end if;

  if v_tender_count > 0 then
    for v_tender in
      select t.*, case when t.payment_method = 'cash' then cb.gl_account_id else ba.gl_account_id end as tender_gl_account
      from public.cash_document_tenders t
      left join public.cash_boxes cb on cb.id = t.cash_box_id and cb.branch_id = v_doc.branch_id and cb.is_active
      left join public.bank_accounts ba on ba.id = t.bank_account_id and ba.branch_id = v_doc.branch_id and ba.is_active
      where t.cash_document_id = v_doc.id order by t.created_at, t.id
    loop
      if v_tender.tender_gl_account is null then
        raise exception 'A tender source has no active GL account' using errcode = '22023';
      end if;
      if v_tender.currency_code <> v_doc.currency_code or abs(v_tender.exchange_rate - v_doc.exchange_rate) > 0.00000001 then
        raise exception 'Tender currency or exchange rate does not match the voucher' using errcode = '22023';
      end if;
      v_tender_base := round(v_tender.amount * v_tender.exchange_rate, 2);
      v_base_amount := v_base_amount + v_tender_base;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', v_tender.tender_gl_account,
        'debit', case when v_doc.document_type in ('receipt', 'supplier_refund') then v_tender_base else 0 end,
        'credit', case when v_doc.document_type in ('payment', 'customer_refund') then v_tender_base else 0 end,
        'currency_code', v_tender.currency_code, 'exchange_rate', v_tender.exchange_rate,
        'description', coalesce(v_tender.reference_number, v_doc.document_number)));
    end loop;
    if round(v_base_amount, 2) <> round(v_new_amount * v_doc.exchange_rate, 2) then
      raise exception 'Tender total does not match the voucher amount' using errcode = '23514';
    end if;
  else
    if v_doc.payment_method = 'cash' then
      select gl_account_id into v_gl_account from public.cash_boxes
      where id = v_new_cash and branch_id = v_doc.branch_id and is_active;
    else
      select gl_account_id into v_gl_account from public.bank_accounts
      where id = v_new_bank and branch_id = v_doc.branch_id and is_active;
    end if;
    if v_gl_account is null then
      raise exception 'لا يمكن التعديل: مصدر الخزينة أو البنك المختار بلا حساب دفتري مهيأ' using errcode = 'P0001';
    end if;
    v_base_amount := round(v_new_amount * v_doc.exchange_rate, 2);
    v_lines := jsonb_build_array(jsonb_build_object(
      'account_id', v_gl_account,
      'debit', case when v_doc.document_type in ('receipt', 'supplier_refund') then v_base_amount else 0 end,
      'credit', case when v_doc.document_type in ('payment', 'customer_refund') then v_base_amount else 0 end,
      'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate, 'description', v_doc.document_number));
  end if;
  if v_gl_count > 0 then
    for v_account in
      select a.account_id, a.allocated_amount, a.memo
      from public.cash_document_account_allocations a
      where a.cash_document_id = v_doc.id order by a.created_at, a.id for update
    loop
      v_tender_base := round(v_account.allocated_amount * v_doc.exchange_rate, 2);
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', v_account.account_id,
        'debit', case when v_doc.document_type = 'payment' then v_tender_base else 0 end,
        'credit', case when v_doc.document_type = 'receipt' then v_tender_base else 0 end,
        'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate,
        'description', coalesce(v_account.memo, v_doc.document_number)));
    end loop;
  else
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'account_id', v_control_account,
      'debit', case when v_doc.document_type in ('payment', 'supplier_refund') then v_base_amount else 0 end,
      'credit', case when v_doc.document_type in ('receipt', 'customer_refund') then v_base_amount else 0 end,
      'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate, 'description', v_doc.document_number,
      'party_id', coalesce(v_new_party::text, '')));
  end if;

  if v_doc.document_type in ('payment', 'customer_refund') then
    for v_tender in
      select (entry.value->>'account_id')::uuid as account_id,
             upper(entry.value->>'currency_code') as currency_code,
             sum((entry.value->>'credit')::numeric / nullif((entry.value->>'exchange_rate')::numeric, 0)) as amount
      from jsonb_array_elements(v_lines) as entry(value)
      where coalesce((entry.value->>'credit')::numeric, 0) > 0
      group by (entry.value->>'account_id')::uuid, upper(entry.value->>'currency_code')
    loop
      perform private.assert_treasury_source_balance(
        v_doc.branch_id, v_tender.account_id, v_tender.currency_code, v_new_date, v_tender.amount);
    end loop;
  end if;

  v_adjusted_number := 'JV-' || v_doc.document_number || '-ADJ-'
    || to_char(v_new_date, 'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  v_adjusted_id := private.create_journal_draft_impl(
    v_doc.organization_id, v_doc.branch_id, v_adjusted_number, v_new_date,
    case when v_doc.document_type in ('receipt', 'supplier_refund') then 'Cash receipt ' else 'Cash payment ' end
      || v_doc.document_number || ' (adjusted) — ' || trim(p_reason),
    v_lines);
  perform private.post_journal_impl(v_adjusted_id);

  update public.cash_documents
     set status = 'posted', journal_id = v_adjusted_id, posted_at = now()
   where id = v_doc.id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_doc.organization_id, v_doc.branch_id, auth.uid(), 'journal.reversed', 'journals', v_journal.id,
    jsonb_build_object('journal_number', v_journal.journal_number, 'status', 'posted'),
    jsonb_build_object('reversal_journal_id', v_reversal_id, 'reversal_date', v_new_date, 'reason', trim(p_reason)));
  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_doc.organization_id, v_doc.branch_id, auth.uid(), 'treasury.voucher.edited', 'cash_documents', v_doc.id,
    jsonb_build_object('party_id', v_doc.party_id, 'cash_box_id', v_doc.cash_box_id, 'bank_account_id', v_doc.bank_account_id,
      'document_date', v_doc.document_date, 'amount', v_doc.amount, 'journal_id', v_journal.id),
    jsonb_build_object('party_id', v_new_party, 'cash_box_id', v_new_cash, 'bank_account_id', v_new_bank,
      'document_date', v_new_date, 'amount', v_new_amount, 'journal_id', v_adjusted_id,
      'reversal_journal_id', v_reversal_id, 'reason', trim(p_reason)));
end;
$function$;

create or replace function public.edit_posted_cash_document(
  p_cash_document_id uuid, p_party_id uuid, p_cash_box_id uuid, p_bank_account_id uuid,
  p_document_date date, p_amount numeric, p_reference_number text, p_notes text, p_reason text
) returns void
language sql security invoker set search_path = ''
as $function$ select private.edit_posted_cash_document_impl($1, $2, $3, $4, $5, $6, $7, $8, $9); $function$;
create or replace function private.edit_posted_cash_transfer_impl(
  p_transfer_id uuid, p_transfer_date date,
  p_source_cash_box_id uuid, p_source_bank_account_id uuid,
  p_destination_cash_box_id uuid, p_destination_bank_account_id uuid,
  p_amount numeric, p_reference_number text, p_notes text, p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_transfer public.cash_transfers%rowtype;
  v_journal public.journals%rowtype;
  v_source_gl uuid;
  v_destination_gl uuid;
  v_new_date date;
  v_new_amount numeric;
  v_new_source_cash uuid;
  v_new_source_bank uuid;
  v_new_dest_cash uuid;
  v_new_dest_bank uuid;
  v_period_count integer;
  v_reversal_id uuid;
  v_reversal_number text;
  v_adjusted_id uuid;
  v_adjusted_number text;
  v_base_amount numeric;
  v_source_balance numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason for editing the posted transfer is required' using errcode = '22023';
  end if;
  select * into v_transfer from public.cash_transfers where id = p_transfer_id for update;
  if not found then raise exception 'Cash transfer not found' using errcode = 'P0002'; end if;
  if v_transfer.status <> 'posted' then
    raise exception 'Only posted transfers can be edited here' using errcode = '22023';
  end if;
  if not private.has_permission('treasury.manage', v_transfer.branch_id)
     or not private.has_permission('accounting.journal.create', v_transfer.branch_id)
     or not private.has_permission('accounting.journal.post', v_transfer.branch_id) then
    raise exception 'Treasury management and journal create/post permissions are required' using errcode = '42501';
  end if;
  if v_transfer.journal_id is null then
    raise exception 'Posted transfer journal link is missing' using errcode = '23514';
  end if;
  select * into v_journal from public.journals where id = v_transfer.journal_id for update;
  if not found or v_journal.status <> 'posted' or v_journal.reversal_of is not null then
    raise exception 'The original posted journal is missing or is not editable' using errcode = '23514';
  end if;
  if exists (select 1 from public.journals where reversal_of = v_journal.id) then
    raise exception 'A reversed journal cannot be edited' using errcode = '23514';
  end if;

  v_new_date := coalesce(p_transfer_date, v_transfer.transfer_date);
  v_new_amount := coalesce(p_amount, v_transfer.amount);
  v_new_source_cash := coalesce(p_source_cash_box_id, v_transfer.source_cash_box_id);
  v_new_source_bank := coalesce(p_source_bank_account_id, v_transfer.source_bank_account_id);
  v_new_dest_cash := coalesce(p_destination_cash_box_id, v_transfer.destination_cash_box_id);
  v_new_dest_bank := coalesce(p_destination_bank_account_id, v_transfer.destination_bank_account_id);
  if v_new_amount is null or v_new_amount <= 0 then
    raise exception 'Transfer amount must be greater than zero' using errcode = '22023';
  end if;

  if v_transfer.source_type = 'cash' then
    if v_new_source_cash is null or v_new_source_bank is not null then
      raise exception 'لا يمكن التعديل: مصدر التحويل النقدي يجب أن يكون خزينة واحدة فقط' using errcode = 'P0001';
    end if;
    select gl_account_id into v_source_gl from public.cash_boxes
    where id = v_new_source_cash and branch_id = v_transfer.branch_id and is_active
      and currency_code = v_transfer.currency_code for update;
  else
    if v_new_source_bank is null or v_new_source_cash is not null then
      raise exception 'لا يمكن التعديل: مصدر التحويل البنكي يجب أن يكون حساباً بنكياً واحداً فقط' using errcode = 'P0001';
    end if;
    select gl_account_id into v_source_gl from public.bank_accounts
    where id = v_new_source_bank and branch_id = v_transfer.branch_id and is_active
      and currency_code = v_transfer.currency_code for update;
  end if;

  if v_transfer.destination_type = 'cash' then
    if v_new_dest_cash is null or v_new_dest_bank is not null then
      raise exception 'لا يمكن التعديل: وجهة التحويل النقدي يجب أن تكون خزينة واحدة فقط' using errcode = 'P0001';
    end if;
    select gl_account_id into v_destination_gl from public.cash_boxes
    where id = v_new_dest_cash and branch_id = v_transfer.branch_id and is_active
      and currency_code = v_transfer.currency_code;
  else
    if v_new_dest_bank is null or v_new_dest_cash is not null then
      raise exception 'لا يمكن التعديل: وجهة التحويل البنكي يجب أن تكون حساباً بنكياً واحداً فقط' using errcode = 'P0001';
    end if;
    select gl_account_id into v_destination_gl from public.bank_accounts
    where id = v_new_dest_bank and branch_id = v_transfer.branch_id and is_active
      and currency_code = v_transfer.currency_code;
  end if;

  if v_source_gl is null or v_destination_gl is null then
    raise exception 'لا يمكن التعديل: حساب المصدر أو الوجهة المختار غير مفعّل في هذا الفرع أو عملته مختلفة' using errcode = 'P0001';
  end if;
  if v_source_gl = v_destination_gl then
    raise exception 'لا يمكن التعديل: حساب المصدر والوجهة يجب أن يكونا مختلفين' using errcode = 'P0001';
  end if;
  perform fp.id from public.financial_periods fp
  where fp.organization_id = v_transfer.organization_id
    and v_new_date between fp.start_date and fp.end_date for share;
  select count(*) into v_period_count
  from public.financial_periods fp
  where fp.organization_id = v_transfer.organization_id
    and v_new_date between fp.start_date and fp.end_date and fp.status = 'open';
  if v_period_count <> 1 then
    raise exception 'لا يمكن التعديل: تاريخ التحويل المعدّل يجب أن يقع في فترة مالية مفتوحة واحدة' using errcode = 'P0001';
  end if;

  v_reversal_number := 'REV-' || to_char(v_new_date, 'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.journals(
    organization_id, branch_id, journal_number, journal_date, description,
    status, created_by, reversal_of
  ) values (
    v_transfer.organization_id, v_transfer.branch_id, v_reversal_number, v_new_date,
    'Reversal of ' || v_journal.journal_number || ' — ' || trim(p_reason),
    'draft', auth.uid(), v_journal.id
  ) returning id into v_reversal_id;
  insert into public.journal_lines(
    journal_id, account_code, account_id, cost_center_id, party_id, description,
    debit, credit, currency_code, exchange_rate
  )
  select v_reversal_id, ca.account_code, jl.account_id, jl.cost_center_id, jl.party_id,
         'Reversal: ' || coalesce(jl.description, v_journal.description, v_journal.journal_number),
         jl.credit, jl.debit, jl.currency_code, jl.exchange_rate
  from public.journal_lines jl
  join public.chart_of_accounts ca on ca.id = jl.account_id
  where jl.journal_id = v_journal.id and ca.organization_id = v_journal.organization_id;
  if (select count(*) from public.journal_lines where journal_id = v_reversal_id) < 2 then
    raise exception 'The original journal has no reversible lines' using errcode = '23514';
  end if;
  perform private.post_journal_impl(v_reversal_id);

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('treasury-source:' || v_transfer.branch_id::text || ':' || v_source_gl::text, 0));
  select coalesce(sum((jl.debit - jl.credit) / nullif(jl.exchange_rate, 0)), 0)
    into v_source_balance
  from public.journal_lines jl
  join public.journals j on j.id = jl.journal_id
  where jl.account_id = v_source_gl
    and jl.currency_code = v_transfer.currency_code
    and j.branch_id = v_transfer.branch_id
    and j.status = 'posted'
    and j.journal_date <= v_new_date;
  if round(v_source_balance, 2) + 0.005 < round(v_new_amount, 2) then
    raise exception 'لا يمكن التعديل: رصيد المصدر المتاح % والمبلغ المطلوب % % بعد عكس القيد الأصلي',
      round(v_source_balance, 2), round(v_new_amount, 2), v_transfer.currency_code using errcode = 'P0001';
  end if;

  update public.cash_transfers
     set transfer_date = v_new_date,
         source_cash_box_id = v_new_source_cash,
         source_bank_account_id = v_new_source_bank,
         destination_cash_box_id = v_new_dest_cash,
         destination_bank_account_id = v_new_dest_bank,
         amount = v_new_amount,
         reference_number = case when p_reference_number is null then reference_number else nullif(trim(p_reference_number), '') end,
         notes = case when p_notes is null then notes else nullif(trim(p_notes), '') end
   where id = v_transfer.id;

  v_base_amount := round(v_new_amount * v_transfer.exchange_rate, 2);
  v_adjusted_number := 'JV-' || v_transfer.transfer_number || '-ADJ-'
    || to_char(v_new_date, 'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  v_adjusted_id := private.create_journal_draft_impl(
    v_transfer.organization_id, v_transfer.branch_id, v_adjusted_number, v_new_date,
    'Cash/bank transfer ' || v_transfer.transfer_number || ' (adjusted) — ' || trim(p_reason),
    jsonb_build_array(
      jsonb_build_object('account_id', v_destination_gl, 'debit', v_base_amount, 'credit', 0,
        'currency_code', v_transfer.currency_code, 'exchange_rate', v_transfer.exchange_rate, 'description', 'Transfer in'),
      jsonb_build_object('account_id', v_source_gl, 'debit', 0, 'credit', v_base_amount,
        'currency_code', v_transfer.currency_code, 'exchange_rate', v_transfer.exchange_rate, 'description', 'Transfer out')));
  perform private.post_journal_impl(v_adjusted_id);

  update public.cash_transfers
     set status = 'posted', journal_id = v_adjusted_id, posted_at = now()
   where id = v_transfer.id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_transfer.organization_id, v_transfer.branch_id, auth.uid(), 'journal.reversed', 'journals', v_journal.id,
    jsonb_build_object('journal_number', v_journal.journal_number, 'status', 'posted'),
    jsonb_build_object('reversal_journal_id', v_reversal_id, 'reversal_date', v_new_date, 'reason', trim(p_reason)));
  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_transfer.organization_id, v_transfer.branch_id, auth.uid(), 'treasury.transfer.edited', 'cash_transfers', v_transfer.id,
    jsonb_build_object('transfer_date', v_transfer.transfer_date, 'amount', v_transfer.amount,
      'source_cash_box_id', v_transfer.source_cash_box_id, 'source_bank_account_id', v_transfer.source_bank_account_id,
      'destination_cash_box_id', v_transfer.destination_cash_box_id, 'destination_bank_account_id', v_transfer.destination_bank_account_id,
      'journal_id', v_journal.id),
    jsonb_build_object('transfer_date', v_new_date, 'amount', v_new_amount,
      'source_cash_box_id', v_new_source_cash, 'source_bank_account_id', v_new_source_bank,
      'destination_cash_box_id', v_new_dest_cash, 'destination_bank_account_id', v_new_dest_bank,
      'journal_id', v_adjusted_id, 'reversal_journal_id', v_reversal_id, 'reason', trim(p_reason)));
end;
$function$;

create or replace function public.edit_posted_cash_transfer(
  p_transfer_id uuid, p_transfer_date date,
  p_source_cash_box_id uuid, p_source_bank_account_id uuid,
  p_destination_cash_box_id uuid, p_destination_bank_account_id uuid,
  p_amount numeric, p_reference_number text, p_notes text, p_reason text
) returns void
language sql security invoker set search_path = ''
as $function$ select private.edit_posted_cash_transfer_impl($1, $2, $3, $4, $5, $6, $7, $8, $9, $10); $function$;

revoke all on function private.edit_posted_cash_document_impl(uuid,uuid,uuid,uuid,date,numeric,text,text,text) from public, anon;
grant execute on function private.edit_posted_cash_document_impl(uuid,uuid,uuid,uuid,date,numeric,text,text,text) to authenticated, service_role;
revoke all on function public.edit_posted_cash_document(uuid,uuid,uuid,uuid,date,numeric,text,text,text) from public, anon;
grant execute on function public.edit_posted_cash_document(uuid,uuid,uuid,uuid,date,numeric,text,text,text) to authenticated, service_role;
revoke all on function private.edit_posted_cash_transfer_impl(uuid,date,uuid,uuid,uuid,uuid,numeric,text,text,text) from public, anon;
grant execute on function private.edit_posted_cash_transfer_impl(uuid,date,uuid,uuid,uuid,uuid,numeric,text,text,text) to authenticated, service_role;
revoke all on function public.edit_posted_cash_transfer(uuid,date,uuid,uuid,uuid,uuid,numeric,text,text,text) from public, anon;
grant execute on function public.edit_posted_cash_transfer(uuid,date,uuid,uuid,uuid,uuid,numeric,text,text,text) to authenticated, service_role;







