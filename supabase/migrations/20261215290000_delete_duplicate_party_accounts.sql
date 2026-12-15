-- Delete the duplicate, never-used party accounts 113001 ('العملاء') and
-- 211001 ('الموردون'). They came from the default chart seed as detail
-- placeholders beside the real posting accounts 1200 (customers, 550
-- journal lines on QA) and 2100 (suppliers, 364 lines): both duplicates
-- are inactive, allow_posting=false, zero journal lines, zero children
-- and zero references in every table that foreign-keys chart_of_accounts
-- (verified on QA). The guarded delete can only fire while every NOT
-- EXISTS check holds, so a referenced account is never removed.
-- The real accounts 1200/2100 are untouched.

delete from public.chart_of_accounts a
where a.account_code in ('113001', '211001')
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
