import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const source = readFileSync("src/modules/inventory/InventoryPage.tsx", "utf8");
assert.match(source, /\[sortKey,setSortKey\]=useState\("qty"\)/, "Inventory balances must default to quantity sorting (highest first)");
assert.match(source, /\[sortDirection,setSortDirection\]=useState<"asc"\|"desc">\("desc"\)/, "Inventory must default to descending order for balances");
assert.ok(source.includes('p.product_kind==="service"') || source.includes("product_kind===\"service\""), "Services must be excluded from warehouse balances");
assert.match(source, /function sortRows<T>\(rows:T\[\]\)/, "Inventory sorting must preserve source arrays");
assert.match(source, /localeCompare\(String\(right\?\?""\),ar\?"ar":"en",\{numeric:true,sensitivity:"base"\}\)/, "Inventory text sorting must respect Arabic/English locale and numeric values");
for (const token of ["sortedBalances", "sortedMoves", "sortedTransfers", "sortedCounts", "sortedFifo", "sortedValuations"]) {
  assert.ok(source.includes(token), "Missing sorted inventory register " + token);
}
for (const token of ["balances:", "movements:", "transfers:", "counts:", "valuation:", "fifo_aging:"]) {
  assert.ok(source.includes(token), "Missing sort options for inventory tab " + token);
}
assert.match(source, /aria-label=\{ar\?"ترتيب حسب":"Sort by"\}/, "Sort selector must have an accessible bilingual label");
for (const token of ["visibleBalances.map(x=><tr", "visibleMoves.map(m=><tr", "visibleTransfers.map(x=><tr", "visibleValuations.map(x=><tr", "visibleFifo.map((x,i)=>"]) {
  assert.ok(source.includes(token), "Visible rows must use sorted results: " + token);
}
assert.ok(source.includes("sortedCounts.map(x=><option"), "Stock count selector must use sorted count records");
for (const token of ["sortedBalances.map(x=>[", "sortedMoves.map(m=>[", "sortedTransfers.map(x=>[", "sortedCounts.map(x=>[", "sortedFifo.map(x=>[", "sortedValuations.map(x=>["]) {
  assert.ok(source.includes(token), "Excel export must preserve current sorting: " + token);
}
console.log("Inventory sorting checks passed for balances, movements, transfers, counts, FIFO aging and valuation.");
