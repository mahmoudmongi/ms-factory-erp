import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const purchase = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const sales = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
const migration = readFileSync("supabase/migrations/20261208130000_invoice_register_server_query.sql", "utf8");

for (const [name, source, reservationView] of [
  ["purchase", purchase, "purchase_invoice_source_reservations"],
  ["sales", sales, "sales_invoice_source_reservations"],
]) {
  assert.match(source, /function buildInvoiceRegisterQuery\(selectFields:string,head=false,statusOverride\?:string\)/, name + " must build a server-side register query");
  assert.match(source, /from\("invoice_register"\)/, name + " must read the RLS-safe invoice register view");
  assert.match(source, /\.range\(invoicePage\*invoicePageSize,\(invoicePage\+1\)\*invoicePageSize-1\)/, name + " must page on PostgreSQL");
  assert.match(source, /\.order\(sortColumn\[invoiceSortKey\][\s\S]*?\.order\("document_id",\{ascending:true\}\)/, name + " must sort on PostgreSQL with a deterministic ID tie-break");
  for (const field of ["document_number", "document_date", "party_id", "currency_code", "warehouse_id", "invoice_total"]) {
    assert.ok(source.includes(field), name + " missing server filter/sort field " + field);
  }
  assert.ok(source.includes('from("' + reservationView + '")'), name + " must use aggregated source reservations rather than loading every invoice allocation");
  assert.match(source, /fetchAllRows<any>\(buildInvoiceRegisterQuery/, name + " export must stream all filtered pages from the server query");
  assert.match(source, /invoicePageSize=50/, name + " must use bounded page sizes");
  assert.match(source, /filteredInvoices\.map/, name + " must render the already sorted server page");
  assert.doesNotMatch(source, /sortInvoiceRows\(filteredInvoices\)/, name + " must not re-sort a page locally");
}

assert.match(migration, /security_invoker=true/i);
assert.match(migration, /string_agg\(concat_ws\(' ',pr\.sku,pr\.name_ar,pr\.name_en,pr\.barcode\)/i);
console.log("Sales and purchase invoice server-side sorting, filtering, pagination and reservation contracts passed.");
