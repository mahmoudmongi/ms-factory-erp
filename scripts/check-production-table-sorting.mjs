import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const internal = readFileSync("src/modules/production/InternalProductionPage.tsx", "utf8");
const subcontract = readFileSync("src/modules/production/SubcontractingPage.tsx", "utf8");
const stages = readFileSync("src/modules/production/ProductionStagesPage.tsx", "utf8");
for (const [name, source, rendered, exportToken] of [
  ["internal production", internal, "sortedOrders.map(o=>{const mats=", "sortedOrders.map(o=>{const batches="],
  ["subcontracting", subcontract, "sortedJobs.map(j=>{const mats=", "sortedJobs.map(j=>{const receiptQty="],
]) {
  assert.match(source, /sortDirection===\"asc\"\?\"desc\":\"asc\"/, name + " must support both sort directions");
  assert.match(source, /localeCompare\(String\(right\),ar\?\"ar\":\"en\",\{numeric:true,sensitivity:\"base\"\}\)/, name + " must sort text by the active language with numeric comparison");
  assert.ok(source.includes(rendered), name + " register must render sorted rows");
  assert.ok(source.includes(exportToken), name + " export must preserve sorted row order");
  assert.match(source, /aria-label=\{ar\?\"ترتيب حسب\":\"Sort by\"\}/, name + " sort control must have an accessible bilingual label");
}
assert.ok(stages.includes("sortedOperations.map(op=>{"), "External operation stage table must render sorted rows");
assert.ok(stages.includes('v==="asc"?"desc":"asc"'), "External operation stages must support both sort directions");
assert.ok(stages.includes('String(left).localeCompare(String(right),ar?"ar":"en",{numeric:true,sensitivity:"base"})'), "External operation stages must use locale-aware numeric text sorting");
assert.ok(stages.includes('aria-label={ar?"ترتيب حسب":"Sort by"}'), "External operation sort control must be accessible");
console.log("Production sorting checks passed for internal orders, subcontracting jobs and external operation stages.");assert.ok(stages.includes("sortedOperations.map(op=>{"), "External operation stage table must render sorted rows");
assert.ok(stages.includes('v==="asc"?"desc":"asc"'), "External operation stages must support both sort directions");
assert.ok(stages.includes('String(left).localeCompare(String(right),ar?"ar":"en",{numeric:true,sensitivity:"base"})'), "External operation stages must use locale-aware numeric text sorting");
assert.ok(stages.includes('aria-label={ar?"ترتيب حسب":"Sort by"}'), "External operation sort control must be accessible");
console.log("Production sorting checks passed for internal orders, subcontracting jobs and external operation stages.");
