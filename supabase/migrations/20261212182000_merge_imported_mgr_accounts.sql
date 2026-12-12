-- Actually merge the imported Manager.io (MGR-*) accounts into the native
-- chart of accounts, instead of merely housing them under headers.
--
-- The housing migration (20261212180000) fixed parent/type only, so every
-- amount stayed on the GUID accounts while their native counterparts
-- (4110 sales discounts, 4910 purchase discounts, 7200 subcontracting,
-- 5100 cost of goods sold) remained at zero — balances looked unchanged.
-- This migration retargets every journal line (and every voucher account
-- allocation) from the imported source account to its proper account:
--
--   مصروفات شحن            MGR-67533B02D0 -> 6120 (new, same name)
--   رسوم مصرفية            MGR-66ABC878C7 -> 6130 (new, same name)
--   دعايه وإعلان           MGR-301CDDAE89 -> 6140 (new, same name)
--   مصاريف المركبات        MGR-4483EED186 -> 6150 (new, same name)
--   مصاريف انتقالات        MGR-C68DC0555B -> 6160 (new, same name)
--   التبرعات               MGR-C0BCC500B6 -> 6170 (new, same name)
--   هالك مخزن              MGR-63ACF38C52 -> 6180 (new, same name)
--   نثريات انتاج           MGR-01A14190F7 -> 7110 (new, same name)
--   مصروفات التصنيع لدى الغير MGR-642129B7FB -> 7200 (existing)
--   خصومات المبيعات        MGR-1A99892CF8 -> 4110 (existing)
--   خصومات المشتريات       MGR-46391A190B -> 4910 (existing)
--   Inventory - cost       MGR-AA80B66236 -> 5100 (existing)
--   قرض محمود              MGR-2B4ECCF833 -> 1230 (new, same name)
--   قرض سامح               MGR-7E289A604C -> 1231 (new, same name)
--   قرض                    MGR-9A6A38C24A -> 2310 (new, same name)
--
-- New accounts keep the imported Arabic/English names so displayed labels
-- (purchase-invoice additional-cost lines, voucher allocations) do not
-- change. Amounts, journals and descriptions are untouched — only the
-- account_id/account_code of each line moves, so statement totals by
-- account_type are unchanged and only the per-account balances land on
-- the accounts the user actually reads.
--
-- Afterwards every remaining MGR-* account is deactivated (only when no
-- journal line still references it), as are the empty duplicate control
-- accounts 113001/211001. A tiny rounding residue on 1310 (work in
-- progress, net credit 0.0333 from the subcontract import) is cleared
-- against 4900.
--
-- Code-matched and idempotent: targets are created only for organizations
-- that actually have the source account, so production (starter chart,
-- no imported accounts) is a no-op and re-running changes nothing.

-- 1) Create the missing target accounts (same names as the imported ones)
--    for every organization that has the matching source account.
with mapping(source_code, target_code, name_ar, name_en, account_type, normal_balance, parent_code) as (
  values
    ('MGR-67533B02D0', '6120', 'مصروفات شحن', 'مصروفات شحن', 'expense',       'debit',  '6000'),
    ('MGR-66ABC878C7', '6130', 'رسوم مصرفية', 'رسوم مصرفية', 'expense',       'debit',  '6000'),
    ('MGR-301CDDAE89', '6140', 'دعايه وإعلان', 'دعايه وإعلان', 'expense',       'debit',  '6000'),
    ('MGR-4483EED186', '6150', 'مصاريف المركبات', 'مصاريف المركبات', 'expense',       'debit',  '6000'),
    ('MGR-C68DC0555B', '6160', 'مصاريف انتقالات', 'مصاريف انتقالات', 'expense',       'debit',  '6000'),
    ('MGR-C0BCC500B6', '6170', 'التبرعات', 'التبرعات', 'expense',       'debit',  '6000'),
    ('MGR-63ACF38C52', '6180', 'هالك مخزن', 'هالك مخزن', 'expense',       'debit',  '6000'),
    ('MGR-01A14190F7', '7110', 'نثريات انتاج', 'نثريات انتاج', 'cost_of_sales', 'debit',  '7000'),
    ('MGR-2B4ECCF833', '1230', 'قرض محمود', 'قرض محمود', 'asset',         'debit',  '1000'),
    ('MGR-7E289A604C', '1231', 'قرض سامح', 'قرض سامح', 'asset',         'debit',  '1000'),
    ('MGR-9A6A38C24A', '2310', 'قرض', 'قرض', 'liability',   'credit', '2000')
)
insert into public.chart_of_accounts (
  organization_id, parent_account_id, account_code, name_ar, name_en,
  account_type, normal_balance, allow_posting, is_active
)
select distinct s.organization_id,
  (select p.id from public.chart_of_accounts p
   where p.organization_id = s.organization_id and p.account_code = m.parent_code),
  m.target_code, m.name_ar, m.name_en, m.account_type, m.normal_balance, true, true
from public.chart_of_accounts s
join mapping m on m.source_code = s.account_code
where not exists (
  select 1 from public.chart_of_accounts t
  where t.organization_id = s.organization_id and t.account_code = m.target_code
);

-- 2) Retarget every journal line from the imported source account to its
--    proper account (both the id and the denormalized code).
with mapping(source_code, target_code) as (
  values
    ('MGR-67533B02D0', '6120'),
    ('MGR-66ABC878C7', '6130'),
    ('MGR-301CDDAE89', '6140'),
    ('MGR-4483EED186', '6150'),
    ('MGR-C68DC0555B', '6160'),
    ('MGR-C0BCC500B6', '6170'),
    ('MGR-63ACF38C52', '6180'),
    ('MGR-01A14190F7', '7110'),
    ('MGR-642129B7FB', '7200'),
    ('MGR-1A99892CF8', '4110'),
    ('MGR-46391A190B', '4910'),
    ('MGR-AA80B66236', '5100'),
    ('MGR-2B4ECCF833', '1230'),
    ('MGR-7E289A604C', '1231'),
    ('MGR-9A6A38C24A', '2310')
)
update public.journal_lines jl
set account_id = t.id,
    account_code = m.target_code
from public.chart_of_accounts s
join mapping m on m.source_code = s.account_code
join public.chart_of_accounts t
  on t.organization_id = s.organization_id and t.account_code = m.target_code
where jl.account_id = s.id;

-- 3) Retarget voucher account allocations the same way, so posted
--    receipts/payments keep pointing at the surviving account.
update public.cash_document_account_allocations alloc
set account_id = t.id
from public.chart_of_accounts s
join public.chart_of_accounts t
  on t.organization_id = s.organization_id
 and t.account_code = case s.account_code
   when 'MGR-67533B02D0' then '6120'
   when 'MGR-66ABC878C7' then '6130'
   when 'MGR-301CDDAE89' then '6140'
   when 'MGR-4483EED186' then '6150'
   when 'MGR-C68DC0555B' then '6160'
   when 'MGR-C0BCC500B6' then '6170'
   when 'MGR-63ACF38C52' then '6180'
   when 'MGR-01A14190F7' then '7110'
   when 'MGR-642129B7FB' then '7200'
   when 'MGR-1A99892CF8' then '4110'
   when 'MGR-46391A190B' then '4910'
   when 'MGR-AA80B66236' then '5100'
   when 'MGR-2B4ECCF833' then '1230'
   when 'MGR-7E289A604C' then '1231'
   when 'MGR-9A6A38C24A' then '2310'
 end
where alloc.account_id = s.id
  and s.account_code like 'MGR-%';

-- 4) Deactivate the imported GUID accounts (only once no journal line
--    references them any more) and the empty duplicate control accounts.
update public.chart_of_accounts a
set is_active = false, allow_posting = false
where (a.account_code like 'MGR-%' or a.account_code in ('113001', '211001'))
  and not exists (select 1 from public.journal_lines jl where jl.account_id = a.id);

-- 5) Clear the 1310 rounding residue (net credit 0.0333 on QA) against
--    the inventory-count gains account 4900. Guarded by journal number
--    and by a tiny absolute balance, so other databases are untouched.
do $$
declare
  v_src record;
  v_1310 uuid;
  v_4900 uuid;
  v_net numeric := 0;
  v_amount numeric := 0;
  v_journal_date date;
  v_new_journal uuid;
begin
  if exists (select 1 from public.journals where journal_number = 'MGR-COR-WIP-ROUND') then
    return;
  end if;
  select j.organization_id, j.branch_id, j.created_by, max(j.journal_date) as journal_date
    into v_src
  from public.journals j
  join public.journal_lines jl on jl.journal_id = j.id
  where jl.account_code = '1310' and j.status = 'posted'
  group by j.organization_id, j.branch_id, j.created_by
  limit 1;
  if not found then
    return;
  end if;

  select id into v_1310 from public.chart_of_accounts
  where organization_id = v_src.organization_id and account_code = '1310';
  select id into v_4900 from public.chart_of_accounts
  where organization_id = v_src.organization_id and account_code = '4900';
  if v_1310 is null or v_4900 is null then
    return;
  end if;

  select coalesce(sum(jl.debit - jl.credit), 0) into v_net
  from public.journal_lines jl
  join public.journals j on j.id = jl.journal_id
  where j.organization_id = v_src.organization_id
    and j.status = 'posted'
    and jl.account_code = '1310';
  v_amount := abs(coalesce(v_net, 0));
  if v_amount < 0.00005 or v_amount > 1 then
    return;
  end if;
  v_journal_date := coalesce(v_src.journal_date, current_date);

  insert into public.journals (
    organization_id, branch_id, journal_number, journal_date, description,
    status, created_by, posted_at
  ) values (
    v_src.organization_id, v_src.branch_id, 'MGR-COR-WIP-ROUND', v_journal_date,
    'تصحيح استيراد: تصفير فرق تقريب مخزون تحت التشغيل (1310) مقابل أرباح فروق الجرد (4900)',
    'posted', v_src.created_by, now()
  ) returning id into v_new_journal;

  if v_net < 0 then
    insert into public.journal_lines (
      journal_id, account_id, account_code, debit, credit, description, currency_code, exchange_rate
    ) values
      (v_new_journal, v_1310, '1310', v_amount, 0,
       'Manager subcontract import rounding residue on work in progress cleared', 'EGP', 1),
      (v_new_journal, v_4900, '4900', 0, v_amount,
       'Manager subcontract import rounding residue cleared to inventory count gains', 'EGP', 1);
  else
    insert into public.journal_lines (
      journal_id, account_id, account_code, debit, credit, description, currency_code, exchange_rate
    ) values
      (v_new_journal, v_4900, '4900', v_amount, 0,
       'Manager subcontract import rounding residue cleared to inventory count gains', 'EGP', 1),
      (v_new_journal, v_1310, '1310', 0, v_amount,
       'Manager subcontract import rounding residue on work in progress cleared', 'EGP', 1);
  end if;
end $$;
