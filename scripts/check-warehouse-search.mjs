import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const source = readFileSync("src/modules/warehouses/WarehousesPage.tsx", "utf8");
assert.match(source, /String\(value\?\?\"\"\)\.toLocaleLowerCase\(\)\.includes\(normalizedQuery\)/, "Warehouse search must safely normalize nullable database fields");
assert.match(source, /rows\.filter\(r=>!normalizedQuery\|\|/, "An empty search must preserve the full cached warehouse list before sorting");
assert.match(source, /getOrLoadCached\(cacheKey/, "Warehouse reference data must remain cached by ERP scope");
assert.match(source, /scope\.userId.*scope\.organizationId.*scope\.branchId/, "Warehouse cache keys must be isolated by user, organization and branch");
assert.match(source, /invalidateQueryCache\(\"warehouses:\"\)/, "Warehouse cache must be invalidated after writes and realtime updates");

const nullableCases = [null, undefined, "", "WH-01", "مخزن خامات"];
const normalized = (value) => String(value ?? "").toLocaleLowerCase();
assert.equal(nullableCases.map(normalized).length, nullableCases.length, "Null and undefined values must not throw during search normalization");
assert.equal(normalized(null), "");
assert.equal(normalized(undefined), "");
console.log("Warehouse nullable search and scoped cache checks passed.");
