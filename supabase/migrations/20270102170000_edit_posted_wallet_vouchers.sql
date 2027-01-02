-- Posted receipt/payment vouchers held on an e-wallet could not be corrected: the edit
-- dialog offered bank accounts only and the implementation accepted a cash box or a
-- bank account, so a wallet voucher carried the wrong source with no way to fix it.
-- The implementation now understands a third source kind (wallet_accounts) and keeps the
-- legacy bank mirror in step with the chosen wallet.

drop function if exists public.edit_posted_cash_document(uuid, uuid, uuid, uuid, date, numeric, text, text, text, numeric);
drop function if exists private.edit_posted_cash_document_impl(uuid, uuid, uuid, uuid, date, numeric, text, text, text, numeric);

CREATE OR REPLACE FUNCTION private.edit_posted_cash_document_impl(p_cash_document_id uuid, p_party_id uuid, p_cash_box_id uuid, p_bank_account_id uuid, p_wallet_account_id uuid, p_document_date date, p_amount numeric, p_reference_number text, p_notes text, p_reason text, p_bank_fees numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_doc public.cash_documents%rowtype;
  v_journal public.journals%rowtype;
  v_new_party uuid;
  v_new_cash uuid;
  v_new_bank uuid;
  v_new_wallet uuid;
  v_new_date date;
  v_new_amount numeric;
  v_new_fees numeric;
  v_fee_account uuid;
  v_fee_base numeric := 0;
  v_fee_applied boolean := false;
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
  v_new_wallet := coalesce(p_wallet_account_id, v_doc.wallet_account_id);
  v_new_date := coalesce(p_document_date, v_doc.document_date);
  v_new_amount := coalesce(p_amount, v_doc.amount);
  v_new_fees := coalesce(p_bank_fees, coalesce(v_doc.bank_fees, 0));
  if v_new_fees < 0 then
    raise exception 'Bank fees cannot be negative' using errcode = '23514';
  end if;
  if v_new_fees > 0 and v_doc.payment_method = 'cash' then
    raise exception 'Bank fees apply to bank or wallet vouchers only' using errcode = '22023';
  end if;
  if v_new_fees > coalesce(v_new_amount, 0) then
    raise exception 'Bank fees cannot exceed the voucher amount' using errcode = '23514';
  end if;
  if v_new_fees > 0 then
    v_fee_account := coalesce(v_doc.bank_fees_account_id,
      (select id from public.chart_of_accounts where organization_id = v_doc.organization_id
        and account_code = '6130' and is_active and allow_posting));
    if v_fee_account is null then
      raise exception 'Bank charges account 6130 is not configured' using errcode = '23514';
    end if;
    v_fee_base := round(v_new_fees * v_doc.exchange_rate, 2);
  end if;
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
     and (v_new_cash is distinct from v_doc.cash_box_id or v_new_bank is distinct from v_doc.bank_account_id
          or v_new_wallet is distinct from v_doc.wallet_account_id) then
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
    elsif v_doc.payment_method = 'wallet' then
      if v_new_wallet is null or v_new_cash is not null then
        raise exception 'لا يمكن التعديل: سند المحفظة يجب أن يرتبط بمحفظة واحدة فقط' using errcode = 'P0001';
      end if;
      if not exists (select 1 from public.wallet_accounts wa
        where wa.id = v_new_wallet and wa.branch_id = v_doc.branch_id and wa.is_active
          and wa.currency_code = v_doc.currency_code) then
        raise exception 'لا يمكن التعديل: المحفظة المختارة غير مفعّلة في هذا الفرع أو عملتها مختلفة' using errcode = 'P0001';
      end if;
      -- the legacy bank mirror follows the wallet so old bank-based reports stay consistent
      v_new_bank := (select wa.legacy_bank_account_id from public.wallet_accounts wa where wa.id = v_new_wallet);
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
         wallet_account_id = v_new_wallet,
         document_date = v_new_date,
         amount = v_new_amount,
         bank_fees = v_new_fees,
         bank_fees_account_id = coalesce(v_fee_account, bank_fees_account_id),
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

  if exists (select 1 from public.cash_document_tenders where cash_document_id = v_doc.id) then
    update public.cash_document_tenders t set bank_fees = 0 where t.cash_document_id = v_doc.id;
    update public.cash_document_tenders t set bank_fees = v_new_fees
      where t.id = (select t2.id from public.cash_document_tenders t2
        where t2.cash_document_id = v_doc.id and t2.payment_method <> 'cash'
        order by t2.created_at, t2.id limit 1);
  end if;
  if v_tender_count > 0 then
    for v_tender in
      select t.*, case when t.payment_method = 'cash' then cb.gl_account_id
                          when wa.gl_account_id is not null then wa.gl_account_id
                          else ba.gl_account_id end as tender_gl_account
      from public.cash_document_tenders t
      left join public.cash_boxes cb on cb.id = t.cash_box_id and cb.branch_id = v_doc.branch_id and cb.is_active
      left join public.bank_accounts ba on ba.id = t.bank_account_id and ba.branch_id = v_doc.branch_id and ba.is_active
      left join public.wallet_accounts wa on wa.id = t.wallet_account_id and wa.branch_id = v_doc.branch_id and wa.is_active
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
      if v_fee_base > 0 and not v_fee_applied and v_tender.payment_method <> 'cash' then
        if v_fee_base > v_tender_base then
          raise exception 'Bank fees cannot exceed the bank source amount' using errcode = '23514';
        end if;
        if v_doc.document_type in ('receipt', 'supplier_refund') then v_tender_base := v_tender_base - v_fee_base;
        else v_tender_base := v_tender_base + v_fee_base; end if;
        v_fee_applied := true;
      end if;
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
    if v_fee_base > 0 and not v_fee_applied then
      raise exception 'Bank fees need a bank or wallet source' using errcode = '22023';
    end if;
    if v_fee_base > 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', v_fee_account, 'debit', v_fee_base, 'credit', 0,
        'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate,
        'description', 'Bank charges / ' || v_doc.document_number));
    end if;
  else
    if v_doc.payment_method = 'cash' then
      select gl_account_id into v_gl_account from public.cash_boxes
      where id = v_new_cash and branch_id = v_doc.branch_id and is_active;
    elsif v_doc.payment_method = 'wallet' then
      select gl_account_id into v_gl_account from public.wallet_accounts
      where id = v_new_wallet and branch_id = v_doc.branch_id and is_active;
    else
      select gl_account_id into v_gl_account from public.bank_accounts
      where id = v_new_bank and branch_id = v_doc.branch_id and is_active;
    end if;
    if v_gl_account is null then
      raise exception 'لا يمكن التعديل: مصدر الخزينة أو البنك المختار بلا حساب دفتري مهيأ' using errcode = 'P0001';
    end if;
    v_base_amount := round(v_new_amount * v_doc.exchange_rate, 2);
    if v_fee_base > 0 then
      if v_fee_base > v_base_amount then
        raise exception 'Bank fees cannot exceed the bank source amount' using errcode = '23514';
      end if;
      if v_doc.document_type in ('receipt', 'supplier_refund') then
        v_lines := jsonb_build_array(jsonb_build_object(
          'account_id', v_gl_account, 'debit', v_base_amount - v_fee_base, 'credit', 0,
          'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate, 'description', v_doc.document_number));
      else
        v_lines := jsonb_build_array(jsonb_build_object(
          'account_id', v_gl_account, 'debit', 0, 'credit', v_base_amount + v_fee_base,
          'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate, 'description', v_doc.document_number));
      end if;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', v_fee_account, 'debit', v_fee_base, 'credit', 0,
        'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate,
        'description', 'Bank charges / ' || v_doc.document_number));
    else
      v_lines := jsonb_build_array(jsonb_build_object(
        'account_id', v_gl_account,
        'debit', case when v_doc.document_type in ('receipt', 'supplier_refund') then v_base_amount else 0 end,
        'credit', case when v_doc.document_type in ('payment', 'customer_refund') then v_base_amount else 0 end,
        'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate, 'description', v_doc.document_number));
    end if;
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
      'wallet_account_id', v_doc.wallet_account_id,
      'document_date', v_doc.document_date, 'amount', v_doc.amount, 'journal_id', v_journal.id),
    jsonb_build_object('party_id', v_new_party, 'cash_box_id', v_new_cash, 'bank_account_id', v_new_bank,
      'wallet_account_id', v_new_wallet,
      'document_date', v_new_date, 'amount', v_new_amount, 'journal_id', v_adjusted_id,
      'bank_fees', v_new_fees, 'reversal_journal_id', v_reversal_id, 'reason', trim(p_reason)));
end;
$function$;

CREATE OR REPLACE FUNCTION public.edit_posted_cash_document(
  p_cash_document_id uuid, p_party_id uuid, p_cash_box_id uuid, p_bank_account_id uuid,
  p_wallet_account_id uuid, p_document_date date, p_amount numeric, p_reference_number text,
  p_notes text, p_reason text, p_bank_fees numeric DEFAULT NULL::numeric
) RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
declare
  v_linked boolean;
begin
  select (production_order_id is not null or subcontract_job_id is not null) into v_linked
  from public.cash_documents where id = p_cash_document_id;
  if coalesce(v_linked, false) then
    raise exception 'Payment vouchers linked to a cost order cannot be edited after posting; post an adjusting voucher instead'
      using errcode = '22023';
  end if;
  perform private.edit_posted_cash_document_impl($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11);
end;
$function$;

revoke all on function private.edit_posted_cash_document_impl(uuid, uuid, uuid, uuid, uuid, date, numeric, text, text, text, numeric) from public, anon;
grant execute on function private.edit_posted_cash_document_impl(uuid, uuid, uuid, uuid, uuid, date, numeric, text, text, text, numeric) to authenticated;
revoke all on function public.edit_posted_cash_document(uuid, uuid, uuid, uuid, uuid, date, numeric, text, text, text, numeric) from public, anon;
grant execute on function public.edit_posted_cash_document(uuid, uuid, uuid, uuid, uuid, date, numeric, text, text, text, numeric) to authenticated;
