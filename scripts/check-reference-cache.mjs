import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const warehouses = readFileSync("src/modules/warehouses/WarehousesPage.tsx", "utf8");
const units = readFileSync("src/modules/units/UnitsPage.tsx", "utf8");
const purchaseInvoices = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const salesInvoices = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
const treasury = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");
const salesDelivery = readFileSync("src/modules/trading/SalesDeliveryPage.tsx", "utf8");
const purchaseReceiving = readFileSync("src/modules/trading/PurchaseReceivingPage.tsx", "utf8");
const subcontracting = readFileSync("src/modules/production/SubcontractingPage.tsx", "utf8");
const internalProduction = readFileSync("src/modules/production/InternalProductionPage.tsx", "utf8");

for (const [name, source, namespace] of [
  ["warehouses", warehouses, "warehouses:"],
  ["units", units, "units:"],
]) {
  assert.match(source, /getErpScope\(\)/, name + " cache key must use the active ERP scope");
  assert.match(source, /getOrLoadCached\(cacheKey/, name + " reference data must use the shared cache");
  assert.match(source, /scope\.userId.*scope\.organizationId.*scope\.branchId/, name + " cache key must isolate user, organization and branch");
  assert.ok(source.includes('invalidateQueryCache("' + namespace + '")'), name + " cache namespace must be invalidated after writes and realtime changes");
  assert.match(source, /load\(force=false\)/, name + " must support an explicit forced refresh");
  assert.match(source, /useErpRealtimeRefresh/, name + " must refresh after relevant realtime changes");
}

console.log("Warehouse and unit scoped reference-cache contracts passed.");

for (const [name, source] of [["purchase invoices", purchaseInvoices], ["sales invoices", salesInvoices]]) {
  assert.match(source, /async function cachedRows<T>/, name + " must share the typed cached query helper");
  assert.match(source, /getOrLoadCached(?:<T\[\]>)?\(key/, name + " reference query results must use the shared cache");
  assert.match(source, /erp-reference:\$\{scope\.userId\}:\$\{scope\.organizationId\}:\$\{scope\.branchId\}:/, name + " cache must be isolated by user, organization and branch");
  for (const key of ["products", "parties", "warehouses", "currencies", "units", "product-variants", "product-units"]) {
    assert.ok(source.includes('referenceKey+"' + key + '"'), name + " missing cached reference namespace " + key);
  }
  assert.match(source, /invalidateQueryCache\("erp-reference:"\)/, name + " must invalidate reference data on realtime changes");
  assert.match(source, /load\(force=false\)/, name + " must support forced refresh");
}

console.log("Invoice workflow reference-cache contracts passed.");

assert.match(treasury, /async function cachedRows<T>/, "treasury must share the typed cached query helper");
assert.match(treasury, /treasury-reference:\$\{scope\.userId\}:\$\{scope\.organizationId\}:\$\{scope\.branchId\}:/, "treasury cache must be isolated by user, organization and branch");
for (const key of ["cash-boxes", "bank-accounts", "wallet-accounts", "currencies", "chart-of-accounts", "parties"]) {
  assert.ok(treasury.includes('referenceKey+"' + key + '"'), "treasury missing cached reference namespace " + key);
}
assert.match(treasury, /invalidateQueryCache\("treasury-reference:"\)/, "treasury must invalidate its scoped reference data on changes");
assert.match(treasury, /load\(force=false\)/, "treasury must support explicit forced refresh");

console.log("Treasury reference-cache contracts passed.");

for (const [name, source, keys] of [
  ["sales delivery", salesDelivery, ["products", "warehouses"]],
  // Receiving deliberately uses "parties:all" (active + inactive, for resolving
  // names on existing orders) instead of the shared active-only "parties" key.
  ["purchase receiving", purchaseReceiving, ["products", "parties:all", "warehouses", "product-units"]],
]) {
  assert.match(source, /async function cachedRows<T>/, name + " must use the shared typed cached query helper");
  assert.match(source, /getOrLoadCached<T\[\]>\(key/, name + " must preserve typed cache entries");
  assert.match(source, /erp-reference:\$\{scope\.userId\}:\$\{scope\.organizationId\}:\$\{scope\.branchId\}:/, name + " cache must be scoped to user, organization and branch");
  for (const key of keys) assert.ok(source.includes('referenceKey+"' + key + '"'), name + " missing cached reference " + key);
  assert.match(source, /invalidateQueryCache\("erp-reference:"\)/, name + " must invalidate reference data after realtime changes");
}
console.log("Sales delivery and purchase receiving reference-cache contracts passed.");

for (const [name, source, keys] of [
  ["subcontracting", subcontracting, ["products", "parties", "warehouses", "units", "product-variants", "product-units"]],
  ["internal production", internalProduction, ["products", "warehouses", "units", "product-variants", "product-units"]],
]) {
  assert.match(source, /async function cachedRows<T>/, name + " must use the typed cached query helper");
  assert.match(source, /getOrLoadCached<T\[\]>\(key/, name + " must preserve typed cache entries");
  assert.match(source, /erp-reference:\$\{scope\.userId\}:\$\{scope\.organizationId\}:\$\{scope\.branchId\}:/, name + " cache must be isolated by user, organization and branch");
  for (const key of keys) assert.ok(source.includes('referenceKey+"' + key + '"'), name + " missing cached reference " + key);
  assert.match(source, /invalidateQueryCache\("erp-reference:"\)/, name + " must invalidate reference data on realtime changes");
  // The manufacturing loaders take extra optional arguments (silent background refresh and
  // whether reference tables must be refetched); the contract is that a forced refresh is supported.
  assert.match(source, /load\(force=false[,)]/, name + " must support explicit forced refresh");
  assert.match(source, /useErpRealtimeRefresh/, name + " must refresh on relevant changes");
}
console.log("Manufacturing reference-cache contracts passed.");
