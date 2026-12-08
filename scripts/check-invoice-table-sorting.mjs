import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const purchase = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const sales = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");

for (const [name, source] of [["purchase", purchase], ["sales", sales]]) {
  assert.match(source, /function toggleInvoiceSort\(key:string\)/, name + " invoice register must expose sortable headers");
  assert.match(source, /function sortInvoiceRows\(rows:Invoice\[\]\)/, name + " invoice rows must be sorted from typed data");
  assert.match(source, /sortInvoiceRows\(filteredInvoices\)\.map/, name + " displayed invoice rows must use the selected sort order");
  for (const key of ["number", "date", "warehouse", "total", "paid", "returned", "outstanding", "payment", "status", "journal"]) {
    assert.ok(source.includes('invoiceSortHeader(') && source.includes('"' + key + '"'), name + " missing sortable invoice field " + key);
  }
  assert.match(source, /localeCompare\(String\(y\),ar\?"ar":"en",\{numeric:true,sensitivity:"base"\}\)/, name + " text sorting must be locale-aware and numeric");
}

console.log("Purchase and sales invoice register sorting checks passed.");
