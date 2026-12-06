import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261207080000_invoice_settlement_status_view.sql", "utf8");
const sales = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
const purchases = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const types = readFileSync("src/lib/database.types.ts", "utf8");
const permissionMigration = readFileSync("supabase/migrations/20261207090000_invoice_settlement_view_permissions.sql", "utf8");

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

for (const page of [sales, purchases]) {
 assert.match(page, /from\("invoice_settlement_status"\)/);
 assert.match(page, /settlementAmount\(i\.id,"paid_amount"\)/);
 assert.match(page, /settlementAmount\(i\.id,"returned_amount"\)/);
 assert.match(page, /settlementAmount\(i\.id,"outstanding_amount"\)/);
 assert.match(page, /\{t\.paymentStatus\}/);
 assert.match(page, /\{i\.currency_code\}/);
 assert.match(page, /settlementAmount\(invoice\.id,"paid_amount"\)/);
}
assert.match(types, /invoice_settlement_status: \{/);
assert.match(types, /outstanding_amount: number \| null/);

const invoiceTotal = 1000, paid = 400, returned = 100;
assert.equal(Math.max(0, invoiceTotal - paid - returned), 500);
assert.equal(Math.min(paid, Math.max(invoiceTotal - returned, 0)), 400);
console.log("Invoice settlement status checks passed.");
