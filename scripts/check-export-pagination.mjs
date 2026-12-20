import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const erp = readFileSync("src/lib/erp.ts", "utf8");
assert.match(erp, /export async function fetchAllRows<T = any>\(query: any, pageSize = 1000\)/, "Shared paged loader must be exported");
assert.match(erp, /query\.range\(offset, offset \+ pageSize - 1\)/, "Paged loader must advance through server-side ranges");
assert.match(erp, /if \(page\.length < pageSize\) break/, "Paged loader must stop only after the final short page");
assert.match(erp, /pageSize > 1000/, "Page size must stay within the PostgREST row window");

const modules = [
  "src/modules/trading/SalesInvoicePage.tsx",
  "src/modules/trading/PurchaseInvoicePage.tsx",
  "src/modules/trading/ReturnsPage.tsx",
  "src/modules/trading/SalesDeliveryPage.tsx",
  "src/modules/trading/PurchaseReceivingPage.tsx",
  "src/modules/treasury/TreasuryPage.tsx",
  "src/modules/parties/PartiesPage.tsx",
  "src/modules/accounting/AccountingPage.tsx",
  "src/modules/hr/HRPage.tsx",
  "src/modules/production/InternalProductionPage.tsx",
  "src/modules/production/SubcontractingPage.tsx",
];
for (const path of modules) {
  const source = readFileSync(path, "utf8");
  assert.ok(source.includes("fetchAllRows"), path + " must use the shared paginated loader");
  assert.doesNotMatch(source, /\.limit\((250|300|500|1000|2000)\)/, path + " must not silently cap a register/export");
}

const dashboard = readFileSync("src/modules/dashboard/DashboardPage.tsx", "utf8");
assert.match(dashboard, /needsTrend\?cachedRows<\{document_date:string;document_type:string\}>\(withDashboardDateRange\(supabase\.from\("documents"\)\.select\("document_date,document_type"\)/, "Dashboard trend data must be fetched only for selected analytics charts, paginated and cached");
assert.ok(dashboard.includes('const needsTrend=view==="analytics"') && dashboard.includes('fetchAllRows<any>(query)'), "Trend queries must remain scoped to analytics and use the paginated loader");
assert.ok(!dashboard.includes(".limit(5000)"), "Dashboard analytics must not silently truncate at a large fixed limit");

const salesInvoice = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
assert.ok(!salesInvoice.includes('from("sales_invoice_source_reservations")'), "Sales invoice page must not load delivery reservations after direct-invoice simplification");
assert.ok(!salesInvoice.includes('select("source_line_id,reserved_quantity")'), "Sales invoice page must not load aggregated reservation quantities");
const invoiceRegisterMigration = readFileSync("supabase/migrations/20261208130000_invoice_register_server_query.sql", "utf8");
assert.match(invoiceRegisterMigration, /a\.delivery_line_id as source_line_id[\s\S]*sum\(a\.quantity\)/, "Sales reservation view must aggregate delivery-line reservations in PostgreSQL");
assert.ok(!readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8").includes('from("purchase_invoice_source_reservations")'), "Purchase invoice page must not load receipt reservations after direct-invoice simplification");
assert.ok(!salesInvoice.includes('select("invoice_line_id,undefined")'), "Malformed allocation projection must not return undefined fields");

console.log("Export pagination contracts passed for trade, returns, treasury, parties, accounting, HR and manufacturing registers.");
