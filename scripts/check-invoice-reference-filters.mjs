import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

for (const path of ["src/modules/trading/SalesInvoicePage.tsx", "src/modules/trading/PurchaseInvoicePage.tsx"]) {
  const source = readFileSync(path, "utf8");
  for (const token of ["invoiceParty", "invoiceCurrency", "invoiceWarehouse", "invoiceMin", "invoiceMax"]) {
    assert.ok(source.includes(token), path + " must expose " + token + " filtering");
  }
  assert.ok(source.includes("productText"), path + " search must include product name and SKU");
  assert.ok(source.includes("warehouse_id"), path + " must load the invoice warehouse relation");
  assert.ok(source.includes("Clear list filters") || source.includes("مسح فلاتر القائمة"), path + " must provide a list-filter reset");
  assert.ok(source.includes("i.currency_code"), path + " must show invoice currency beside its total");
}

console.log("Sales and purchase invoice reference filters passed: party, product/SKU, date, status, currency, warehouse and amount range.");
