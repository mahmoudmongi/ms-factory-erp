import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration=readFileSync("supabase/migrations/20261207150000_financial_budgets_vs_actual.sql","utf8");
const monthGuard=readFileSync("supabase/migrations/20261207151000_budget_month_boundary_guard.sql","utf8");
const page=readFileSync("src/modules/accounting/BudgetsPage.tsx","utf8");
const accounting=readFileSync("src/modules/accounting/AccountingPage.tsx","utf8");
const test=readFileSync("supabase/tests/financial_budget_gate.sql","utf8");
const versionMigration=readFileSync("supabase/migrations/20261207160000_financial_budget_versions_annual_close.sql","utf8");
const versionTest=readFileSync("supabase/tests/financial_budget_versions_gate.sql","utf8");
const cancelRevisionMigration=readFileSync("supabase/migrations/20261207161000_financial_budget_cancel_revision.sql","utf8");
const versionSequenceMigration=readFileSync("supabase/migrations/20261207162000_financial_budget_version_sequence.sql","utf8");
const budgetIndexes=readFileSync("supabase/migrations/20261207167000_financial_budget_fk_indexes.sql","utf8");
const invokerWrappers=readFileSync("supabase/migrations/20261207168000_financial_budget_invoker_wrappers.sql","utf8");

for(const fragment of [
 "financial_budgets","financial_budget_lines","enable row level security",
 "revoke insert,update,delete",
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
assert.ok(versionMigration.includes("accounting.budget.manage"),"Budget edits must use a dedicated manage permission");
assert.ok(versionMigration.includes("accounting.budget.approve"),"Budget approval must use a separate permission");
assert.ok(versionMigration.includes("accounting.budget.close"),"Budget close must use a separate permission");
assert.ok(versionMigration.includes("create_financial_budget_revision"),"Budget versions must support revisions");
assert.ok(versionMigration.includes("close_financial_budget"),"Budgets must support annual close");
assert.ok(versionMigration.includes("superseded_by"),"Previous approved versions must remain as history");
assert.ok(cancelRevisionMigration.includes("cancel_financial_budget_revision")&&cancelRevisionMigration.includes("'cancelled'"),"Draft revisions must be cancellable and retained in history");
assert.ok(versionSequenceMigration.includes("v_next_version"),"Cancelled version numbers must never be reused");
assert.ok(budgetIndexes.includes("financial_budget_lines_account_idx")&&budgetIndexes.includes("financial_budgets_approved_by_idx"),"Budget foreign keys must be indexed");
assert.ok(invokerWrappers.includes("security invoker")&&invokerWrappers.includes("private.approve_financial_budget_impl"),"Public budget RPCs must use invoker wrappers over private implementations");
assert.ok(versionTest.includes("Budget public RPC wrappers must remain SECURITY INVOKER"),"Budget integration gate must assert invoker-safe public wrappers");
assert.ok(page.includes('db.rpc("create_financial_budget_revision"'),"Budget UI must create revisions through RPC");
assert.ok(page.includes('db.rpc("close_financial_budget"'),"Budget UI must close through RPC");
assert.ok(page.includes('db.rpc("cancel_financial_budget_revision"'),"Budget UI must cancel draft revisions through RPC");
assert.ok(page.includes('db.rpc("get_my_budget_access"'),"Budget UI must load independent permissions");
assert.ok(page.includes("version_number")&&page.includes("can_approve")&&page.includes("can_close"),"Budget UI must show versions and gate approval/close separately");
assert.ok(accounting.includes('<BudgetsPage language={language}/>'),"Budget UI must be reachable from accounting");
assert.ok(versionTest.includes("revision copying/cancellation, non-reused versions, accountant manage-only access, admin approval and annual close guards")&&versionTest.includes("Superseded budget version is not available for historical comparison")&&versionTest.includes("Closed budget version is not available for historical comparison"),"Version test must cover revision copy, approval separation and close guard");
assert.ok(test.includes("rollback;")&&test.includes("Approved budget unexpectedly accepted an edit"),"Rollback integration test must cover approval lock");
console.log("Budget contract checks passed: monthly actuals, versioned revisions, separate manage/approve/close permissions, annual close guards and Excel export.");
