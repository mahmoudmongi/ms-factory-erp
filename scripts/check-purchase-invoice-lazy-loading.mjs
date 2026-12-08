import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const loadStart = page.indexOf("async function load(){");
const entryStart = page.indexOf("async function loadEntryData");
const helpersStart = page.indexOf("const receiptById=", entryStart);
assert.ok(loadStart >= 0 && entryStart > loadStart && helpersStart > entryStart, "Purchase invoice loaders must remain separate");
const initialLoad = page.slice(loadStart, entryStart);
const entryLoad = page.slice(entryStart, helpersStart);

for (const query of [
  'from("products")',
  'from("product_variants")',
  'from("product_units")',
  'from("purchase_receipts")',
  'from("purchase_receipt_lines")',
  'from("inventory_valuation")',
  'from("purchase_invoice_allocations")',
  'from("units_of_measure")'
]) {
  assert.ok(!initialLoad.includes(query), "Initial invoice list load must defer " + query);
  assert.ok(entryLoad.includes(query), "Invoice-entry loader must fetch " + query);
}
assert.ok(page.includes('useEffect(()=>{if((show||selectedInvoice)&&!entryLoaded)void loadEntryData();}'), "Entry data should load only when the new-invoice form or invoice details are opened");
assert.ok(page.includes("entryLoadInFlight.current"), "Deferred loading must prevent duplicate concurrent requests");
assert.ok(page.includes("saving||entryLoading"), "Invoice save must remain disabled while entry data is loading");

console.log("Purchase invoice lazy-loading contracts passed.");
