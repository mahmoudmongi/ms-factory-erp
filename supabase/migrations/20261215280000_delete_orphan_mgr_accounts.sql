-- Delete orphan legacy Manager-import accounts (codes like 'MGR-01A14190F7').
-- Verified on QA: 35 accounts, all inactive, zero references in every
-- table that foreign-keys chart_of_accounts (journal_lines, bank_accounts,
-- cash_boxes, wallet_accounts, cash_document_account_allocations,
-- financial_budget_lines, fixed_assets x3, treasury_opening_balances,
-- chart_of_accounts parent). The delete is guarded per-row with NOT EXISTS
-- on each referencing table, so an account that gained any reference can
-- never be removed by this migration. Active accounts are untouched.
-- Not reversible by design (orphans only); restore from backup if needed.

delete from public.chart_of_accounts a
where a.account_code like 'MGR-%'
  and not a.is_active
  and not exists (select 1 from public.journal_lines jl where jl.account_id = a.id)
  and not exists (select 1 from public.chart_of_accounts c where c.parent_account_id = a.id)
  and not exists (select 1 from public.bank_accounts ba where ba.gl_account_id = a.id)
  and not exists (select 1 from public.cash_boxes cb where cb.gl_account_id = a.id)
  and not exists (select 1 from public.wallet_accounts wa where wa.gl_account_id = a.id)
  and not exists (select 1 from public.cash_document_account_allocations caa where caa.account_id = a.id)
  and not exists (select 1 from public.financial_budget_lines fbl where fbl.account_id = a.id)
  and not exists (select 1 from public.fixed_assets fa where fa.asset_account_id = a.id or fa.accumulated_depreciation_account_id = a.id or fa.depreciation_expense_account_id = a.id)
  and not exists (select 1 from public.treasury_opening_balances tob where tob.equity_account_id = a.id);
