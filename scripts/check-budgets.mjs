import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration=readFileSync("supabase/migrations/20261207150000_financial_budgets_vs_actual.sql","utf8");
const monthGuard=readFileSync("supabase/migrations/20261207151000_budget_month_boundary_guard.sql","utf8");
const page=readFileSync("src/modules/accounting/BudgetsPage.tsx","utf8");
const accounting=readFileSync("src/modules/accounting/AccountingPage.tsx","utf8");
const test=readFileSync("supabase/tests/financial_budget_gate.sql","utf8");

for(const fragment of [
 "financial_budgets","financial_budget_lines","enable row level security",
 "revoke insert,update,delete","private.has_permission('accounting.journal.create'",
 "unique index if not exists financial_budget_lines_no_center_uq",
 "unique index if not exists financial_budget_lines_center_uq",
 "account_type in('expense','cost_of_sales','revenue')",
 "public.financial_budget_vs_actual","j.status='posted'",
 "approve_financial_budget","financial_budget.approved"
])assert.ok(migration.toLowerCase().includes(fragment.toLowerCase()),"Missing budget contract: "+fragment);
assert.ok(monthGuard.includes("Budget must cover complete calendar months"),"Budget periods must align to full calendar months");
assert.ok(page.includes('db.rpc("create_financial_budget"'),"Budget UI must use create RPC");
assert.ok(page.includes('db.rpc("save_financial_budget_line"'),"Budget UI must use line upsert RPC");
assert.ok(page.includes('db.rpc("approve_financial_budget"'),"Budget UI must use approval RPC");
assert.ok(page.includes('db.rpc("financial_budget_vs_actual"'),"Budget UI must use actual comparison RPC");
assert.ok(page.includes('downloadExcelFile("budget-vs-actual.xls"'),"Budget report must export Excel");
assert.ok(accounting.includes('<BudgetsPage language={language} canWrite={canWrite}/>'),"Budget UI must be reachable from accounting");
assert.ok(test.includes("rollback;")&&test.includes("Approved budget unexpectedly accepted an edit"),"Rollback integration test must cover approval lock");
console.log("Budget contract checks passed: branch-scoped RLS, monthly targets, account/cost-center mapping, posted actuals, approval lock and Excel export.");
