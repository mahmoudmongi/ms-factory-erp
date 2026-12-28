-- Permanent guards for the classes of defect that let invoice SA-0002 look settled
-- (owner report 2026-12-28). The accounting rules were enforced by convention inside
-- posting RPCs only, so one forgotten column distorted money silently:
--   * an invoice journal could move 1200/2100 without naming the party;
--   * an invoice could be linked to a journal whose control amount differs from its net;
--   * a voucher allocation could point at another party's invoice or exceed it;
--   * nothing at the database level required a posted journal to balance.
-- These are now deferred constraint triggers, so every writer (RPC, repair script,
-- future code) is checked at COMMIT. They run at commit time on purpose: posting
-- writes the journal, its lines and the invoice link in one transaction.
--
-- The open-period rule is deliberately NOT a trigger: legitimate data-repair and
-- historical import paths post into periods that are already closed. It stays a
-- read-only audit (supabase/audit/accounting_guards.sql) and an RPC precondition.

create or replace function private.assert_journal_balanced(p_journal_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_journal public.journals%rowtype;
  v_debit numeric;
  v_credit numeric;
  v_lines integer;
begin
  select * into v_journal from public.journals where id = p_journal_id;
  if not found or v_journal.status <> 'posted' then
    return;
  end if;
  select coalesce(sum(coalesce(l.debit, 0)), 0),
         coalesce(sum(coalesce(l.credit, 0)), 0),
         count(*)
    into v_debit, v_credit, v_lines
  from public.journal_lines l
  where l.journal_id = p_journal_id;
  if v_lines > 0 and abs(v_debit - v_credit) > 0.001 then
    raise exception 'القيد % غير متوازن: مدين % ≠ دائن % / journal % is not balanced: debit % vs credit %',
      coalesce(v_journal.journal_number, p_journal_id::text), round(v_debit, 4), round(v_credit, 4),
      coalesce(v_journal.journal_number, p_journal_id::text), round(v_debit, 4), round(v_credit, 4)
      using errcode = '23514';
  end if;
end;
$$;

create or replace function private.assert_journal_party_attribution(p_journal_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_journal public.journals%rowtype;
  v_missing text;
begin
  select * into v_journal from public.journals where id = p_journal_id;
  if not found or v_journal.status <> 'posted' then
    return;
  end if;
  select string_agg(l.account_code || ' ' || coalesce(l.debit, 0) || '/' || coalesce(l.credit, 0), ', ')
    into v_missing
  from public.journal_lines l
  where l.journal_id = p_journal_id
    and l.account_code in ('1200', '2100')
    and l.party_id is null;
  if v_missing is not null then
    raise exception 'القيد % يحرّك حساب مدينين/دائنين بدون طرف: % / journal % moves a control account without a party: %',
      coalesce(v_journal.journal_number, p_journal_id::text), v_missing,
      coalesce(v_journal.journal_number, p_journal_id::text), v_missing
      using errcode = '23514',
            hint = 'حدّد الطرف على سطر 1200/2100 قبل الترحيل / set the party on the 1200/2100 line before posting';
  end if;
end;
$$;

-- An invoice must be linked to a journal that carries its own party for the full
-- document net. Without this the settlement readers guess who owes what.
create or replace function private.assert_invoice_journal_link(p_document_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
  v_journal_id uuid;
  v_control text;
  v_party_sum numeric;
  v_control_sum numeric;
  v_net numeric;
  v_rate numeric;
begin
  select * into v_doc from public.documents where id = p_document_id;
  if not found or v_doc.status <> 'posted' or v_doc.document_type not in ('sales_invoice', 'purchase_invoice') then
    return;
  end if;

  if v_doc.document_type = 'sales_invoice' then
    select journal_id into v_journal_id from public.sales_invoices where document_id = p_document_id;
    v_control := '1200';
  else
    select journal_id into v_journal_id from public.purchase_invoices where document_id = p_document_id;
    v_control := '2100';
  end if;
  if v_journal_id is null then
    return;
  end if;

  select coalesce(sum(coalesce(l.debit, 0)), 0),
         coalesce(sum(case when l.party_id = v_doc.party_id then coalesce(l.debit, 0) else 0 end), 0)
    into v_control_sum, v_party_sum
  from public.journal_lines l
  join public.journals j on j.id = l.journal_id
  where l.journal_id = v_journal_id
    and l.account_code = v_control
    and j.status = 'posted';

  if abs(v_control_sum - v_party_sum) > 0.001 then
    raise exception 'الفاتورة % مرتبطة بقيد يحرّك % بمبلغ لطرف آخر / invoice % is linked to a journal whose % line belongs to another party',
      v_doc.document_number, v_control, v_doc.document_number, v_control
      using errcode = '23514';
  end if;

  if v_doc.party_id is not null and v_control_sum > 0.001 then
    -- the invoice net has one owner: private.document_net_amounts (line discounts included)
    select n.amount into v_net
    from private.document_net_amounts(v_doc.organization_id, v_doc.document_date) n
    where n.document_id = p_document_id;
    v_rate := coalesce(nullif(v_doc.exchange_rate, 0), 1);
    -- invoices may present the control line tax-inclusive or tax-exclusive; both are documented totals
    if abs(v_net * v_rate - v_control_sum) > 0.01
       and abs((v_net - coalesce(v_doc.tax_amount, 0)) * v_rate - v_control_sum) > 0.01 then
      raise exception 'قيد الفاتورة % بمبلغ % لا يطابق صافي الفاتورة % / invoice % journal % does not match the document net %',
        v_doc.document_number, round(v_control_sum, 2), round(v_net * v_rate, 2),
        v_doc.document_number, round(v_control_sum, 2), round(v_net * v_rate, 2)
        using errcode = '23514';
    end if;
  end if;
end;
$$;

create or replace function private.assert_allocation_integrity(p_allocation_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_alloc public.cash_document_allocations%rowtype;
  v_voucher public.cash_documents%rowtype;
  v_invoice public.documents%rowtype;
  v_total numeric;
begin
  select * into v_alloc from public.cash_document_allocations where id = p_allocation_id;
  if not found then
    return;
  end if;
  select * into v_voucher from public.cash_documents where id = v_alloc.cash_document_id;
  select * into v_invoice from public.documents where id = v_alloc.invoice_document_id;
  if v_voucher.id is null or v_invoice.id is null then
    raise exception 'توزيع السند يشير إلى سند أو فاتورة غير موجودة / allocation points at a missing voucher or invoice'
      using errcode = '23503';
  end if;
  if v_alloc.allocated_amount <= 0 then
    raise exception 'مبلغ التوزيع يجب أن يكون موجباً / allocation amount must be positive' using errcode = '23514';
  end if;
  if v_invoice.document_type not in ('sales_invoice', 'purchase_invoice') then
    raise exception 'لا يمكن توزيع سند على مستند من نوع % / cannot allocate to a % document',
      v_invoice.document_type, v_invoice.document_type using errcode = '23514';
  end if;
  if v_voucher.party_id is distinct from v_invoice.party_id then
    raise exception 'السند % لطرف مختلف عن فاتورة % / voucher % belongs to a different party than invoice %',
      v_voucher.document_number, v_invoice.document_number,
      v_voucher.document_number, v_invoice.document_number using errcode = '23514';
  end if;
  if coalesce(v_voucher.organization_id, v_invoice.organization_id) <> v_invoice.organization_id then
    raise exception 'السند والفاتورة في منشأتين مختلفتين / voucher and invoice belong to different organizations'
      using errcode = '23514';
  end if;
  select coalesce(sum(a.allocated_amount), 0) into v_total
  from public.cash_document_allocations a where a.cash_document_id = v_alloc.cash_document_id;
  if v_total > coalesce(v_voucher.amount, 0) + 0.01 then
    raise exception 'توزيعات السند % (%) تتجاوز مبلغ السند (%) / voucher % allocations % exceed the voucher amount %',
      v_voucher.document_number, round(v_total, 2), round(coalesce(v_voucher.amount, 0), 2),
      v_voucher.document_number, round(v_total, 2), round(coalesce(v_voucher.amount, 0), 2)
      using errcode = '23514';
  end if;
end;
$$;

create or replace function private.trg_assert_journal_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_journal_balanced(new.id);
  perform private.assert_journal_party_attribution(new.id);
  return null;
end;
$$;

create or replace function private.trg_assert_journal_line_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_journal_id uuid;
  v_document_id uuid;
begin
  v_journal_id := coalesce(new.journal_id, old.journal_id);
  if v_journal_id is null then
    return null;
  end if;
  perform private.assert_journal_balanced(v_journal_id);
  perform private.assert_journal_party_attribution(v_journal_id);
  select si.document_id into v_document_id from public.sales_invoices si where si.journal_id = v_journal_id;
  if v_document_id is not null then
    perform private.assert_invoice_journal_link(v_document_id);
  end if;
  select pi.document_id into v_document_id from public.purchase_invoices pi where pi.journal_id = v_journal_id;
  if v_document_id is not null then
    perform private.assert_invoice_journal_link(v_document_id);
  end if;
  return null;
end;
$$;

create or replace function private.trg_assert_invoice_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.document_id is not null then
    perform private.assert_invoice_journal_link(new.document_id);
  end if;
  return null;
end;
$$;

create or replace function private.trg_assert_allocation_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_allocation_integrity(coalesce(new.id, old.id));
  return null;
end;
$$;

drop trigger if exists journals_assert_integrity on public.journals;
create constraint trigger journals_assert_integrity
after insert or update on public.journals
deferrable initially deferred
for each row execute function private.trg_assert_journal_integrity();

drop trigger if exists journal_lines_assert_integrity on public.journal_lines;
create constraint trigger journal_lines_assert_integrity
after insert or update or delete on public.journal_lines
deferrable initially deferred
for each row execute function private.trg_assert_journal_line_integrity();

drop trigger if exists sales_invoices_assert_link on public.sales_invoices;
create constraint trigger sales_invoices_assert_link
after insert or update on public.sales_invoices
deferrable initially deferred
for each row execute function private.trg_assert_invoice_link();

drop trigger if exists purchase_invoices_assert_link on public.purchase_invoices;
create constraint trigger purchase_invoices_assert_link
after insert or update on public.purchase_invoices
deferrable initially deferred
for each row execute function private.trg_assert_invoice_link();

drop trigger if exists cash_document_allocations_assert_integrity on public.cash_document_allocations;
create constraint trigger cash_document_allocations_assert_integrity
after insert or update or delete on public.cash_document_allocations
deferrable initially deferred
for each row execute function private.trg_assert_allocation_integrity();

revoke all on function private.assert_journal_balanced(uuid) from public, anon;
revoke all on function private.assert_journal_party_attribution(uuid) from public, anon;
revoke all on function private.assert_invoice_journal_link(uuid) from public, anon;
revoke all on function private.assert_allocation_integrity(uuid) from public, anon;
revoke all on function private.assert_journal_balanced(uuid) from public, anon, authenticated, service_role;
revoke all on function private.assert_journal_party_attribution(uuid) from public, anon, authenticated, service_role;
revoke all on function private.assert_invoice_journal_link(uuid) from public, anon, authenticated, service_role;
revoke all on function private.assert_allocation_integrity(uuid) from public, anon, authenticated, service_role;
revoke all on function private.trg_assert_journal_integrity() from public, anon;
revoke all on function private.trg_assert_journal_line_integrity() from public, anon;
revoke all on function private.trg_assert_invoice_link() from public, anon;
revoke all on function private.trg_assert_allocation_integrity() from public, anon;
