-- Delete GL account 112002 ('محفظة فودافون كاش') for good. Its bank row
-- WALLET_LEGACY was deleted by 20261215270000 (zero references); the GL
-- was only deactivated then. Verified on QA: zero journal lines, zero
-- children, and no bank/cash-box/wallet/allocation/budget/fixed-asset/
-- opening-balance references remain. Guarded with NOT EXISTS on every
-- referencing table so the delete can never fire on a used account.
-- Active wallet GLs (112003/112004) are untouched.

delete from public.chart_of_accounts a
where a.account_code = '112002'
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
