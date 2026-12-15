-- Restore the two party control accounts 113001 ('العملاء') and 211001
-- ('الموردون') deleted as duplicates by 20261215290000. Per the owner's
-- chart design each party area pairs a detail/posting account (1200
-- customers, 2100 suppliers — active, untouched) with a summary/control
-- counterpart; these rows are restored exactly as they were before the
-- deletion: inactive and allow_posting=false (they were deactivated by
-- 20261212182000 after the Manager-import merge, with zero journal lines
-- and zero references, so nothing posts to them either way). Inserted
-- only for organizations that already have the parent account and do not
-- already have the code. Reversible: re-run the guarded delete in
-- 20261215290000.

insert into public.chart_of_accounts (organization_id, account_code, name_ar, name_en, account_type, normal_balance, allow_posting, is_active, parent_account_id)
select parent.organization_id, '113001', 'العملاء', 'Accounts Receivable', 'asset', 'debit', false, false, parent.id
from public.chart_of_accounts parent
where parent.account_code = '1000'
  and not exists (
    select 1 from public.chart_of_accounts a
    where a.organization_id = parent.organization_id and a.account_code = '113001'
  );

insert into public.chart_of_accounts (organization_id, account_code, name_ar, name_en, account_type, normal_balance, allow_posting, is_active, parent_account_id)
select parent.organization_id, '211001', 'الموردون', 'Accounts Payable', 'liability', 'credit', false, false, parent.id
from public.chart_of_accounts parent
where parent.account_code = '2000'
  and not exists (
    select 1 from public.chart_of_accounts a
    where a.organization_id = parent.organization_id and a.account_code = '211001'
  );
