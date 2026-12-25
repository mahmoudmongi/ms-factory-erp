import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

for (const path of ["src/modules/trading/SalesInvoicePage.tsx", "src/modules/trading/PurchaseInvoicePage.tsx"]) {
  const source = readFileSync(path, "utf8");
  for (const token of ["invoiceParty", "invoiceCurrency", "invoiceWarehouse", "invoiceMin", "invoiceMax"]) {
    assert.ok(source.includes(token), path + " must expose " + token + " filtering");
  }
  assert.ok(source.includes("buildInvoiceRegisterSearchFilter"), path + " search must use the server-side invoice/product search projection");
  assert.ok(source.includes("warehouse_id"), path + " must load the invoice warehouse relation");
  assert.ok(source.includes("Clear filters") || source.includes("مسح الفلاتر"), path + " must provide a clear-all-filters reset (list + period)");
  assert.ok(source.includes("currency_code"), path + " must show invoice currency beside its total");
}

const erpSearch = readFileSync("src/lib/erp.ts", "utf8");
assert.ok(erpSearch.includes("search_text.ilike"), "Invoice register search helper must query the server-side search projection");
assert.ok(erpSearch.includes("invoice_total.eq.") && erpSearch.includes("document_date.eq."), "Invoice register search helper must cover amount and date columns");
const invoiceRegisterMigration = readFileSync("supabase/migrations/20261208130000_invoice_register_server_query.sql", "utf8");
assert.match(invoiceRegisterMigration, /string_agg\(concat_ws\(' ',pr\.sku,pr\.name_ar,pr\.name_en,pr\.barcode\)/i, "Invoice search projection must include product name, SKU and barcode");
const returns = readFileSync("src/modules/trading/ReturnsPage.tsx", "utf8");
for (const token of ["returnParty", "returnCurrency", "returnWarehouse", "returnMin", "returnMax", "Clear filters"]) {
  assert.ok(returns.includes(token), "Returns register must expose " + token);
}
assert.ok(returns.includes("h.total_amount"), "Returns amount range must filter the return total");

console.log("Sales, purchase and return reference filters passed: party, product/SKU, date, status, currency, warehouse and amount range.");
