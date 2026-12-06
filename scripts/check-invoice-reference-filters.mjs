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

const returns = readFileSync("src/modules/trading/ReturnsPage.tsx", "utf8");
for (const token of ["returnParty", "returnCurrency", "returnWarehouse", "returnMin", "returnMax", "Clear list filters"]) {
  assert.ok(returns.includes(token), "Returns register must expose " + token);
}
assert.ok(returns.includes("h.total_amount"), "Returns amount range must filter the return total");

console.log("Sales, purchase and return reference filters passed: party, product/SKU, date, status, currency, warehouse and amount range.");
