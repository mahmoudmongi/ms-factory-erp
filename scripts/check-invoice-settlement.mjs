import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261207080000_invoice_settlement_status_view.sql", "utf8");
const sales = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
const purchases = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const types = readFileSync("src/lib/database.types.ts", "utf8");
const permissionMigration = readFileSync("supabase/migrations/20261207090000_invoice_settlement_view_permissions.sql", "utf8");
const invokerMigration = readFileSync("supabase/migrations/20261207110000_invoice_settlement_invoker_security.sql", "utf8");
const purchaseDisplayMigration = readFileSync("supabase/migrations/20261220130700_purchase_invoice_display_refund_parity.sql", "utf8");
const purchaseRegisterMigration = readFileSync("supabase/migrations/20261220130800_purchase_invoice_register_cost_filter_parity.sql", "utf8");
const registerPushdownMigration = readFileSync("supabase/migrations/20261220131100_invoice_register_pushdown_optimization.sql", "utf8");
const companionParityMigration = readFileSync("supabase/migrations/20261221081500_purchase_invoice_companion_settlement_parity.sql", "utf8");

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

for (const page of [sales, purchases]) {
 if(page===sales)assert.match(page, /rpc\("invoice_settlement_for_branch"/, "Sales invoice settlements must come from the branch-scoped settlement RPC (view-equivalent, parity-tested)");
 assert.match(page, /settlementAmount\(i\.id,"paid_amount"\)/);
 assert.match(page, /settlementAmount\(i\.id,"returned_amount"\)/);
 assert.ok(/settlementAmount\(i\.id,"outstanding_amount"\)/.test(page) || /invoiceOutstanding\(i\.id\)/.test(page), "Outstanding must come from settlement status or the derived invoice outstanding");
 assert.ok(page.includes("{t.paymentStatus}") || page.includes('invoiceSortHeader(t.paymentStatus,"payment")'), "Settlement status column must remain visible when the table is sortable");
 assert.match(page, /\{currencyLabel\(i\.currency_code,ar\)\}/);
 assert.match(page, /settlementAmount\(i\.id,"paid_amount"\)/);
 if(page===sales)assert.match(page, /p_invoice_ids:(invoiceIds|\[id\])/, "Sales register settlements must be scoped to the loaded invoice page ids or a single opened invoice");
}
assert.match(types, /invoice_settlement_status: \{/);
assert.match(types, /outstanding_amount: number \| null/);

const invoiceDocument = readFileSync("src/lib/invoiceDocument.ts", "utf8");
const reports = readFileSync("src/modules/reports/ReportsPage.tsx", "utf8");
assert.ok(reports.includes("financialReports.reportTableDisplay(") && readFileSync("supabase/migrations/20261220123000_report_table_display.sql","utf8").includes("public.report_cash_settlement_display") && readFileSync("supabase/migrations/20261220114125_report_cash_settlement_display.sql","utf8").includes("public.invoice_settlement_for_branch"), "Invoice settlements must use the shared branch-scoped report service");
assert.match(reports, /journalPaid/, "Invoice allocations report must show manual journal settlements");
assert.match(readFileSync("supabase/migrations/20261220114125_report_cash_settlement_display.sql","utf8"), /journal_settled_amount/, "Settlement service must include manual journal amounts");
assert.match(readFileSync("supabase/migrations/20261220114125_report_cash_settlement_display.sql","utf8"), /s\.paid_amount-s\.journal_paid/, "Cash receipts must exclude manual journal settlements");
assert.match(reports, /report==="invoiceAllocations"\?\[t\.document,t\.date,t\.party,t\.amount,t\.cashPaid,t\.journalPaid,t\.returned,t\.paid,t\.outstanding,t\.status\]/, "Invoice allocations report must show cash, manual journals, returns, paid and outstanding");
assert.match(purchases, /rpc\("purchase_invoice_display"/, "Purchase invoice detail costs must be loaded through the server display RPC");
assert.match(purchases, /rpc\("purchase_invoice_register_display"/, "Purchase register totals and page summaries must come from the server display RPC");
assert.match(purchases, /async function ensureInvoiceLines\(/, "Purchase invoice line details must be fetched on demand");
assert.doesNotMatch(purchases, /fetchCachedRowsInChunks<InvoiceLine>/, "The purchase register must not bulk-fetch line details for every invoice on the page");
assert.match(purchaseDisplayMigration, /MGRJV-P/, "Server companion lookup must key by the MGRJV-P<n> journal number");
assert.match(purchaseDisplayMigration, /Reversal of MGRJV-P/, "Server display must net companion reversal journals");
assert.match(purchaseDisplayMigration, /reversal_of/, "Server display must use the indexed reversal link");
assert.match(purchaseDisplayMigration, /account_code<>'6120'/, "Shipping must stay out of supplier payable while remaining visible in detail costs");
assert.match(purchaseDisplayMigration, /tax_amount/, "Purchase display totals must include invoice tax");
assert.match(purchaseDisplayMigration, /s\.outstanding_amount/, "Purchase display must preserve refund and manual-settlement adjustments from the canonical settlement RPC");
assert.match(purchases, /invoiceAdditionalCosts\.map/, "Additional costs must render as total lines in the invoice detail");
assert.match(purchases, /additionalCosts:invoiceAdditionalCosts\.filter\(cost=>cost\.account_code!=="6120"\)\.map/, "Printed purchase invoices must include the non-shipping additional-cost lines");
assert.doesNotMatch(purchases, /from\("journal_lines"\)/, "Purchase companion journal aggregation must not run in the browser");
assert.match(purchases, /invoiceOutstanding\(i\.id\)/, "Purchase list outstanding must come from the server display result");
assert.match(purchaseRegisterMigration, /create or replace view public\.invoice_register/, "Purchase invoice amount filters and sorting must use the server-side register view");
assert.match(purchaseRegisterMigration, /security_barrier=true,security_invoker=true/, "The register view must retain invoker and barrier security");
assert.match(purchaseRegisterMigration, /purchase_invoice_additional_cost_for_document/, "Purchase register totals must include companion costs before filtering and sorting");
assert.match(registerPushdownMigration, /register_docs as not materialized/, "Register filters must be pushed down before aggregating document rows");
assert.match(registerPushdownMigration, /left join public\.invoice_settlement_status s on s\.invoice_document_id=d\.id/, "Register must join settlement rows set-wise rather than laterally per invoice");
assert.match(registerPushdownMigration, /purchase_grouped_costs as not materialized/, "Purchase companion costs must be aggregated set-wise with filter pushdown");
assert.match(registerPushdownMigration, /line_aggregates as not materialized/, "Document line aggregates must preserve pagination filter pushdown");
assert.match(invoiceDocument, /additionalCostsTotal/, "Invoice document total must include companion additional costs");
assert.match(invoiceDocument, /for \(const cost of additionalCosts\) totalRow/, "Invoice document must print one total row per additional-cost account");

// Companion journals are netted consistently: AP and partner equity are control
// accounts, while discounts, freight and other purchase costs retain their signs.
assert.match(companionParityMigration, /g\.account_code<>'2100' and g\.account_code<>'0001'/);
assert.doesNotMatch(companionParityMigration, /g\.account_code<>'2100' and g\.account_code<>'6120'/);
assert.match(companionParityMigration, /purchase_invoice_additional_cost_for_document\(d\.branch_id,d\.id\)/, "Settlement and dashboard calculations must include companion adjustments");
assert.match(companionParityMigration, /CREATE OR REPLACE VIEW public\.invoice_settlement_status/);
assert.match(companionParityMigration, /create or replace view public\.invoice_register/);
assert.match(companionParityMigration, /greatest\(0,coalesce\(s\.outstanding_amount,t\.base_total\+t\.extra\)\)/, "Purchase display must not add companion costs twice");

const companionCases = [
  { ref: "18", base: 1275, journal: { "2100": 35, "4910": -50, "6120": 85 }, expected: 1310 },
  { ref: "23", base: 6500.21, journal: { "2100": 100.21, "4910": -300.21, "6120": 200 }, expected: 6400 },
  { ref: "64", base: 31920, journal: { "2100": 600, "4910": -600 }, expected: 31320 },
  { ref: "72", base: 40040, journal: { "2100": 40, "4910": -40 }, expected: 40000 },
  { ref: "74", base: 16640, journal: { "0001": 16640, "2100": -16640 }, expected: 16640 },
  { ref: "88", base: 68025, journal: { "2100": 25, "4910": -25 }, expected: 68000 },
  { ref: "90", base: 27000, journal: { "0001": 27000, "2100": -27000 }, expected: 27000 },
  { ref: "99", base: 35650, journal: { "2100": 50, "4910": -50 }, expected: 35600 },
  { ref: "101", base: 500.02, journal: { "2100": -2625, "7110": 2625 }, expected: 3125.02 },
];
for (const invoice of companionCases) {
  const adjustment = Object.entries(invoice.journal)
    .filter(([account]) => account !== "2100" && account !== "0001")
    .reduce((sum, [, amount]) => sum + amount, 0);
  assert.equal(Number((invoice.base + adjustment).toFixed(2)), invoice.expected, `Purchase invoice ${invoice.ref} companion net`);
}


const invoiceTotal = 1000, paid = 400, returned = 100;
assert.equal(Math.max(0, invoiceTotal - paid - returned), 500);
assert.equal(Math.min(paid, Math.max(invoiceTotal - returned, 0)), 400);
console.log("Invoice settlement status checks passed.");