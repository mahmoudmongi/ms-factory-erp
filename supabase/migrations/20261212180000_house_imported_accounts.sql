-- House every orphan imported account under its proper chart header so the
-- balances land in the right statement section, and settle the one
-- uncleared shipping line found while reviewing the journals.
--
-- The Manager import created its accounts with parent_account_id = null and,
-- for three of them, the wrong account_type:
--   * مصروفات التصنيع لدى الغير (MGR-642129B7FB) and نثريات انتاج
--     (MGR-01A14190F7) were typed "expense" though they are manufacturing
--     costs: their companion debits are capitalized by the MGRJV-PROD-*
--     settlements, exactly like the native 7100/7200 accounts under 7000.
--   * خصومات المبيعات (MGR-1A99892CF8) was typed "expense" though sales
--     discounts are contra-revenue, like the native 4110 account.
-- Display (invoice additional-cost lines, account names) is unchanged:
-- grouping is by account_id and the labels stay the imported ones.
--
-- Journal review also found one uncleared line: the shipping line of
-- companion MGRJV-P77 (100) was never settled, unlike every other shipping
-- companion (reclassified into inventory cost) and invoice 84's shipping
-- (cleared by MGRJV-PROD-24). Note MGRJV-PROD-22 itself is intentional and
-- must not be "fixed" to 2210: it is the only رأسملة (capitalization)
-- settlement, its debit to 4900 offsets the JV-STOCK-MGR-PO-22 stock
-- receipt gain, and the finished goods already sit in 1320 — so the
-- shipping is settled Dr1320 / Cr shipping, leaving 4900's pair netted and
-- the shipping account with only its genuine expense balance (standalone
-- cash shipping payments).
--
-- Code-matched and idempotent, so it is safe on QA (imported data) and on
-- production (starter chart only: unmatched codes simply do not exist and
-- the correction block returns early).

-- 1) Explicit placements: correct type/normal balance and parent header.
with placements(account_code, parent_code, account_type, normal_balance) as (
  values
    ('MGR-642129B7FB', '7000', 'cost_of_sales', 'debit'),  -- مصروفات التصنيع لدى الغير
    ('MGR-01A14190F7', '7000', 'cost_of_sales', 'debit'),  -- نثريات انتاج
    ('MGR-1A99892CF8', '4000', 'revenue',       'debit'),  -- خصومات المبيعات (contra-revenue)
    ('MGR-46391A190B', '4000', 'revenue',       'credit'), -- خصومات المشتريات
    ('MGR-AA80B66236', '5000', 'cost_of_sales', 'debit')   -- Inventory - cost (negative-inventory clearing)
)
update public.chart_of_accounts a
set account_type = pl.account_type,
    normal_balance = pl.normal_balance,
    parent_account_id = (
      select p.id from public.chart_of_accounts p
      where p.account_code = pl.parent_code
        and p.organization_id = a.organization_id
    )
from placements pl
where a.account_code = pl.account_code;

-- 2) Every remaining orphan (imported MGR accounts not listed above, legacy
--    cash/bank/wallet/capital/supplier accounts) is housed under the header
--    of its own type. The seven starter headers stay roots.
update public.chart_of_accounts a
set parent_account_id = (
  select h.id from public.chart_of_accounts h
  where h.organization_id = a.organization_id
    and h.account_code = case a.account_type
      when 'asset' then '1000'
      when 'liability' then '2000'
      when 'equity' then '3000'
      when 'revenue' then '4000'
      when 'expense' then '6000'
      when 'cost_of_sales' then '7000'
    end
)
where a.parent_account_id is null
  and a.account_code not in ('1000', '2000', '3000', '4000', '5000', '6000', '7000');

-- 3) Settle purchase invoice 77's shipping line into the finished-goods
--    inventory of production order 22 (Dr1320 / Cr مصروفات شحن).
do $$
declare
  v_src record;
  v_ship numeric := 0;
  v_1320 uuid;
  v_ship_account uuid;
  v_new_journal uuid;
begin
  select * into v_src
  from public.journals
  where journal_number = 'MGRJV-PROD-22' and status = 'posted';
  if not found then
    return;
  end if;
  if exists (select 1 from public.journals where journal_number = 'MGR-COR-P77-SHIP') then
    return;
  end if;

  select id into v_1320 from public.chart_of_accounts
  where account_code = '1320' and organization_id = v_src.organization_id;
  select id into v_ship_account from public.chart_of_accounts
  where account_code = 'MGR-67533B02D0' and organization_id = v_src.organization_id;

  select coalesce(sum(jl.debit - jl.credit), 0) into v_ship
  from public.journal_lines jl
  join public.journals j on j.id = jl.journal_id
  where j.journal_number = 'MGRJV-P77' and jl.account_code = 'MGR-67533B02D0';

  if v_1320 is null or v_ship_account is null or coalesce(v_ship, 0) <= 0 then
    return;
  end if;

  insert into public.journals (
    organization_id, branch_id, journal_number, journal_date, description,
    status, created_by, posted_at
  ) values (
    v_src.organization_id, v_src.branch_id, 'MGR-COR-P77-SHIP', v_src.journal_date,
    'تصحيح استيراد: تسوية شحن فاتورة شراء 77 ضمن تكلفة مخزون إنتاج تام أمر إنتاج 22 (من مصروفات الشحن إلى المخزون، كباقي شحن فواتير الشراء)',
    'posted', v_src.created_by, now()
  ) returning id into v_new_journal;

  insert into public.journal_lines (
    journal_id, account_id, account_code, debit, credit, description, currency_code, exchange_rate
  ) values
    (v_new_journal, v_1320, '1320', v_ship, 0,
     'Manager purchase invoice 77 shipping capitalized into production order 22 finished goods',
     'EGP', 1),
    (v_new_journal, v_ship_account, 'MGR-67533B02D0', 0, v_ship,
     'Manager purchase invoice 77 shipping settled into production order 22 cost',
     'EGP', 1);
end $$;
