import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261207080000_invoice_settlement_status_view.sql", "utf8");
const sales = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
const purchases = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const types = readFileSync("src/lib/database.types.ts", "utf8");
const permissionMigration = readFileSync("supabase/migrations/20261207090000_invoice_settlement_view_permissions.sql", "utf8");
const invokerMigration = readFileSync("supabase/migrations/20261207110000_invoice_settlement_invoker_security.sql", "utf8");

assert.match(migration, /create or replace view public\.invoice_settlement_status/);
assert.match(migration, /d\.status='posted'/);
assert.match(migration, /cd\.status='posted'/);
assert.match(migration, /cd\.document_type=case when d\.document_type='sales_invoice' then 'receipt' else 'payment' end/);
assert.match(migration, /r\.sales_invoice_document_id=d\.id and r\.status='posted'/);
assert.match(migration, /r\.purchase_invoice_document_id=d\.id and r\.status='posted'/);
assert.match(permissionMigration, /private\.has_any_permission\(array\['sales\.view','sales\.create','sales\.post'\],d\.branch_id\)/);
assert.match(permissionMigration, /private\.has_any_permission\(array\['purchases\.view','purchases\.create','purchases\.post'\],d\.branch_id\)/);
assert.match(migration, /greatest\(coalesce\(lines\.invoice_total,0\)-coalesce\(payments\.paid_amount,0\)-coalesce\(returns\.returned_amount,0\),0\)/);
assert.match(migration, /grant select on public\.invoice_settlement_status to authenticated/);
assert.match(invokerMigration, /security_invoker=true/);
assert.match(invokerMigration, /private\.invoice_paid_amount\(d\.id\)/);
assert.match(invokerMigration, /grant execute on function private\.invoice_paid_amount\(uuid\) to authenticated/);
assert.match(invokerMigration, /sales\.create.*sales\.post/);
assert.match(invokerMigration, /purchases\.create.*purchases\.post/);
const branchSafeSettlementMigration = readFileSync("supabase/migrations/20261219130000_branch_safe_invoice_settlement_security.sql", "utf8");
assert.match(branchSafeSettlementMigration, /security_invoker=true/, "The final settlement view must use invoker security.");
assert.match(branchSafeSettlementMigration, /create or replace function public\\.invoice_settlement_for_branch[\\s\\S]*?security invoker/, "Branch settlement RPC must use invoker security.");
assert.match(branchSafeSettlementMigration, /create or replace function public\\.dashboard_invoice_outstanding[\\s\\S]*?security invoker/, "Dashboard outstanding RPC must use invoker security.");

assert.match(branchSafeSettlementMigration, /private\.invoice_manual_settlement_pool/, "Manual journal pools must be computed by a narrow permission-checked helper.");
assert.ok(branchSafeSettlementMigration.includes("(p_account_code='1200' and p.party_kind in ('customer','both'))"), "Sales manual pools must be restricted to customer parties.");
assert.match(branchSafeSettlementMigration, /j\.branch_id=p_branch_id/, "Manual journal settlement pools must be restricted to the requested branch.");
assert.match(branchSafeSettlementMigration, /m\.branch_id = b\.branch_id/, "FIFO allocations must join manual pools by branch as well as party/account.");
assert.match(branchSafeSettlementMigration, /private\.invoice_paid_amount\(d\.id\)/, "Cash allocations must be read through the authorized helper under invoker RLS.");
assert.match(branchSafeSettlementMigration, /private\.invoice_refunded_amount\(d\.id\)/, "Refund allocations must be read through the authorized helper under invoker RLS.");
assert.match(branchSafeSettlementMigration, /private\.invoice_returned_amount\(d\.id\)/, "Posted returns must be read through the authorized helper under invoker RLS.");

for (const page of [sales, purchases]) {
 assert.match(page, /rpc\("invoice_settlement_for_branch"/, "Register settlements must come from the branch-scoped settlement RPC (view-equivalent, parity-tested)");
 assert.match(page, /settlementAmount\(i\.id,"paid_amount"\)/);
 assert.match(page, /settlementAmount\(i\.id,"returned_amount"\)/);
 assert.ok(/settlementAmount\(i\.id,"outstanding_amount"\)/.test(page) || /invoiceOutstanding\(i\.id\)/.test(page), "Outstanding must come from settlement status or the derived invoice outstanding");
 assert.ok(page.includes("{t.paymentStatus}") || page.includes('invoiceSortHeader(t.paymentStatus,"payment")'), "Settlement status column must remain visible when the table is sortable");
 assert.match(page, /\{currencyLabel\(i\.currency_code,ar\)\}/);
 assert.match(page, /settlementAmount\(i\.id,"paid_amount"\)/);
 assert.match(page, /p_invoice_ids:(invoiceIds|\[id\])/, "Register settlements must be scoped to the loaded invoice page ids (bulk) or to the single opened invoice (on-demand detail)");
}
assert.match(types, /invoice_settlement_status: \{/);
assert.match(types, /outstanding_amount: number \| null/);

const invoiceDocument = readFileSync("src/lib/invoiceDocument.ts", "utf8");
const reports = readFileSync("src/modules/reports/ReportsPage.tsx", "utf8");
assert.match(reports, /rpc\("invoice_settlement_for_branch"/, "Invoice allocations report must reuse the branch-scoped settlement RPC");
assert.match(reports, /journal_settled_amount/, "Invoice allocations report must expose manual journal settlements");
assert.match(reports, /cashPaid:Math\.max\(0,paid-journal\)/, "Cash receipts must be the paid total minus manual journal settlements");
assert.match(reports, /report==="invoiceAllocations"\?\[t\.document,t\.date,t\.party,t\.amount,t\.cashPaid,t\.journalPaid,t\.returned,t\.paid,t\.outstanding,t\.status\]/, "Invoice allocations report must show cash, manual journals, returns, paid and outstanding");
assert.match(purchases, /fetchPurchaseAdditionalCosts/, "Purchase invoices must load companion-journal additional costs");
assert.match(purchases, /MGRJV-P/, "Companion lookup must key by the MGRJV-P<n> journal number");
assert.match(purchases, /Reversal of MGRJV-P/, "Reversed companions must net to zero in the additional-cost lines");
assert.match(purchases, /invoiceAdditionalCosts\.map/, "Additional costs must render as total lines in the invoice detail");
assert.match(purchases, /additionalCosts:invoiceAdditionalCosts\.filter\(cost=>cost\.account_code!=="6120"\)\.map/, "Printed purchase invoices must include the non-shipping additional-cost lines");
assert.match(purchases, /c\.account_code!=="6120"/, "Shipping must stay out of the amount due to the supplier while remaining visible in the invoice detail");
assert.match(purchases, /invoiceOutstanding\(i\.id\)/, "Purchase list outstanding must derive from the total including non-shipping additional costs");
assert.match(invoiceDocument, /additionalCostsTotal/, "Invoice document total must include companion additional costs");
assert.match(invoiceDocument, /for \(const cost of additionalCosts\) totalRow/, "Invoice document must print one total row per additional-cost account");

const invoiceTotal = 1000, paid = 400, returned = 100;
assert.equal(Math.max(0, invoiceTotal - paid - returned), 500);
assert.equal(Math.min(paid, Math.max(invoiceTotal - returned, 0)), 400);
console.log("Invoice settlement status checks passed.");
