import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const migration = readFileSync("supabase/migrations/20261208130000_invoice_register_server_query.sql", "utf8");
const optimizedMigration = readFileSync("supabase/migrations/20261208133000_optimize_invoice_register_settlement_lookup.sql", "utf8");
const sortIndexTrial = readFileSync("supabase/migrations/20261208140000_invoice_register_sort_index.sql", "utf8");
const sortIndexRollback = readFileSync("supabase/migrations/20261208141000_remove_unused_invoice_register_sort_index.sql", "utf8");
const types = readFileSync("src/lib/database.types.ts", "utf8");
const purchase = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const sales = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");

assert.match(migration, /create or replace view public\.invoice_register[\s\S]*security_barrier=true,\s*security_invoker=true/i);
for (const token of ["document_number", "document_date", "party_name_ar", "party_name_en", "warehouse_id", "journal_id", "invoice_total", "paid_amount", "returned_amount", "outstanding_amount", "payment_status", "search_text"]) {
  assert.ok(migration.includes(token), "invoice register missing " + token);
}
assert.match(migration, /private\.has_any_permission\(array\['sales\.view'/);
assert.match(migration, /private\.has_any_permission\(array\['purchases\.view'/);
assert.match(migration, /create or replace view public\.purchase_invoice_source_reservations[\s\S]*security_barrier=true,\s*security_invoker=true/i);
assert.match(migration, /create or replace view public\.sales_invoice_source_reservations[\s\S]*security_barrier=true,\s*security_invoker=true/i);
assert.match(migration, /revoke all on public\.invoice_register,public\.purchase_invoice_source_reservations,public\.sales_invoice_source_reservations from anon,public/i);
assert.match(migration, /grant select on public\.invoice_register,public\.purchase_invoice_source_reservations,public\.sales_invoice_source_reservations to authenticated/i);

for (const [name, source] of [["purchase", purchase], ["sales", sales]]) {
  assert.match(source, /from\("invoice_register"\)/, name + " invoice list must read the server-side register");
  assert.match(source, /\.order\(sortColumn\[/, name + " invoice list must sort using PostgreSQL");
  assert.match(source, /\.range\(invoicePage\*invoicePageSize/, name + " invoice list must paginate using PostgreSQL");
}

console.log("RLS-safe invoice register and source reservation migration contracts passed.");
