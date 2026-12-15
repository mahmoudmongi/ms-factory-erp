-- COA structure + cash-flow classification cleanup (owner-requested):
-- 1. Delete the duplicate party control accounts 113001/211001 for good
--    (guarded: inactive + zero references everywhere). The real posting
--    accounts 1200/2100 are untouched.
-- 2. Reparent cash/bank/wallet GLs under their summary parents 1100
--    (treasury) and 1110 (banks) so the summaries actually roll up their
--    children; previously every cash GL sat directly under 1000 and the
--    two summary accounts had no children at all.
-- 3. Reparent orphan 2240 (freight payable) under 2000 like its siblings.
-- 4. Classify cash_flow_category for every account (was 'unclassified'
--    everywhere): posting accounts by nature, summary headers and cash
--    GLs themselves 'excluded'.
-- Balances, journal lines and codes are untouched; reparenting only
-- changes rollup grouping. Reversible: move the GLs back under 1000 and
-- set cash_flow_category='unclassified'.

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

update public.chart_of_accounts child
set parent_account_id = parent.id
from public.chart_of_accounts parent
where parent.account_code = '1100'
  and child.account_code in ('111001', '111002')
  and child.organization_id = parent.organization_id;

update public.chart_of_accounts child
set parent_account_id = parent.id
from public.chart_of_accounts parent
where parent.account_code = '1110'
  and child.account_code in ('112001', '112002', '112003', '112004')
  and child.organization_id = parent.organization_id;

update public.chart_of_accounts child
set parent_account_id = parent.id
from public.chart_of_accounts parent
where parent.account_code = '2000'
  and child.account_code = '2240'
  and child.organization_id = parent.organization_id;

-- Cash-flow classification. Excluded: summary headers and cash/bank/wallet
-- GLs (cash itself is what the statement explains).
update public.chart_of_accounts
set cash_flow_category = 'excluded'
where account_code in ('1000', '1100', '1110', '111001', '111002', '112001', '112002', '112003', '112004', '2000', '3000', '4000', '5000', '6000', '7000');

-- Financing: equity (owner capital, partner capital, retained earnings)
-- and borrowings.
update public.chart_of_accounts
set cash_flow_category = 'financing'
where account_code in ('0001', '0002', '3100', '3200', '2310');

-- Investing: loans made to partners (receivable loans are investing
-- outflows). No PP&E accounts exist in the seeded chart yet; when fixed
-- asset accounts are added they belong here too.
update public.chart_of_accounts
set cash_flow_category = 'investing'
where account_code in ('1230', '1231');

-- Operating: everything else that posts (receivables, inventory, VAT,
-- payables, accruals, revenue, COGS, expenses, manufacturing costs).
update public.chart_of_accounts
set cash_flow_category = 'operating'
where cash_flow_category = 'unclassified';
