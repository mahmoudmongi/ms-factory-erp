-- Supersede the first shipping correction on QA.
--
-- The step-3 journal first applied on QA (MGR-COR-PROD22-P77, Dr2210 /
-- Cr4900 + Cr shipping) misread MGRJV-PROD-22: its debit to 4900 is the
-- intentional capitalization offset of the JV-STOCK-MGR-PO-22 stock receipt,
-- not a mis-housed 2210 debit. This follow-up reverses that journal in full
-- and posts the correct settlement instead: invoice 77's shipping (100)
-- capitalized into finished-goods inventory (Dr1320 / Cr shipping), the same
-- end state the amended 20261212180000 step 3 produces directly.
--
-- Net effect against the pre-correction data: 2210 unchanged, 4900's
-- order-22 pair (stock gain 1600 / PROD-22 debit 1600) netted, shipping
-- account left with only standalone cash shipping payments.
--
-- Guarded on the superseded journal existing, so it no-ops on production
-- and on any fresh replay of 20261212180000 (which now posts the correct
-- journal directly); idempotent via its own journal number.

do $$
declare
  v_src record;
  v_4900_amount numeric := 0;
  v_2210_amount numeric := 0;
  v_ship_amount numeric := 0;
  v_4900 uuid;
  v_2210 uuid;
  v_1320 uuid;
  v_new_journal uuid;
begin
  select * into v_src
  from public.journals
  where journal_number = 'MGR-COR-PROD22-P77' and status = 'posted';
  if not found then
    return;
  end if;
  if exists (select 1 from public.journals where journal_number = 'MGR-COR2-PROD22-P77') then
    return;
  end if;

  select id into v_4900 from public.chart_of_accounts
  where account_code = '4900' and organization_id = v_src.organization_id;
  select id into v_2210 from public.chart_of_accounts
  where account_code = '2210' and organization_id = v_src.organization_id;
  select id into v_1320 from public.chart_of_accounts
  where account_code = '1320' and organization_id = v_src.organization_id;
  if v_4900 is null or v_2210 is null or v_1320 is null then
    raise exception '4900/2210/1320 account missing for organization %', v_src.organization_id;
  end if;

  select coalesce(sum(jl.credit), 0) into v_4900_amount
  from public.journal_lines jl
  join public.journals j on j.id = jl.journal_id
  where j.journal_number = 'MGR-COR-PROD22-P77' and jl.account_code = '4900';

  select coalesce(sum(jl.debit), 0) into v_2210_amount
  from public.journal_lines jl
  join public.journals j on j.id = jl.journal_id
  where j.journal_number = 'MGR-COR-PROD22-P77' and jl.account_code = '2210';

  select coalesce(sum(jl.credit), 0) into v_ship_amount
  from public.journal_lines jl
  join public.journals j on j.id = jl.journal_id
  where j.journal_number = 'MGR-COR-PROD22-P77' and jl.account_code = 'MGR-67533B02D0';

  insert into public.journals (
    organization_id, branch_id, journal_number, journal_date, description,
    status, created_by, posted_at, reversal_of
  ) values (
    v_src.organization_id, v_src.branch_id, 'MGR-COR2-PROD22-P77', v_src.journal_date,
    'تصحيح استيراد: عكس قيد تصحيح تسوية أمر إنتاج 22 السابق، وتسوية شحن فاتورة شراء 77 ضمن تكلفة مخزون الإنتاج التام للأمر 22',
    'posted', v_src.created_by, now(), v_src.id
  ) returning id into v_new_journal;

  -- Reverse the superseded correction (Cr2210) and restore PROD-22's
  -- intentional 4900 debit offset (Dr4900), then capitalize the shipping
  -- line into finished goods (Dr1320). The shipping reversal (Dr100) and
  -- the new settlement (Cr100) net to zero, so they are omitted here.
  insert into public.journal_lines (
    journal_id, account_id, account_code, debit, credit, description, currency_code, exchange_rate
  ) values
    (v_new_journal, v_4900, '4900', v_4900_amount, 0,
     'Reversal of MGR-COR-PROD22-P77 4900 credit', 'EGP', 1),
    (v_new_journal, v_1320, '1320', v_ship_amount, 0,
     'Manager purchase invoice 77 shipping capitalized into production order 22 finished goods',
     'EGP', 1),
    (v_new_journal, v_2210, '2210', 0, v_2210_amount,
     'Reversal of MGR-COR-PROD22-P77 2210 debit', 'EGP', 1);
end $$;
