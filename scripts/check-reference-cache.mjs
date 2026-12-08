import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const warehouses = readFileSync("src/modules/warehouses/WarehousesPage.tsx", "utf8");
const units = readFileSync("src/modules/units/UnitsPage.tsx", "utf8");

for (const [name, source, namespace] of [
  ["warehouses", warehouses, "warehouses:"],
  ["units", units, "units:"],
]) {
  assert.match(source, /getErpScope\(\)/, name + " cache key must use the active ERP scope");
  assert.match(source, /getOrLoadCached\(cacheKey/, name + " reference data must use the shared cache");
  assert.match(source, /scope\.userId.*scope\.organizationId.*scope\.branchId/, name + " cache key must isolate user, organization and branch");
  assert.match(source, new RegExp('invalidateQueryCache\\("' + namespace + '\\)"'), name + " cache namespace must be invalidated after writes and realtime changes");
  assert.match(source, /load\(force=false\)/, name + " must support an explicit forced refresh");
  assert.match(source, /useErpRealtimeRefresh/, name + " must refresh after relevant realtime changes");
}

console.log("Warehouse and unit scoped reference-cache contracts passed.");
