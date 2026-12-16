import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

// Perf batch A (2026-12-16 conflict audit C1/C2/C5): registers must never be
// silently truncated by a bare .limit() or the PostgREST 1000-row cap, cached
// chunk keys must be bound to their id set, and shared product pickers must
// fetch one union column shape so first-loader-wins cannot shrink a picker.
const read = (p) => readFileSync(p, "utf8");

const trading = read("src/modules/trading/TradingPage.tsx");
assert.doesNotMatch(trading, /\.limit\(200\)/, "Trading orders register must not be capped at 200 (older orders vanish from search)");
assert.match(trading, /fetchAllRows\(supabase\.from\("documents"\)/, "Trading orders must page via fetchAllRows");
assert.match(trading, /fetchAllRows\(supabase\.from\("products"\)/, "Trading products reference must page via fetchAllRows (1000-row cap)");
assert.match(trading, /fetchAllRows\(supabase\.from\("parties"\)/, "Trading parties reference must page via fetchAllRows (1000-row cap)");

const stages = read("src/modules/production/ProductionStagesPage.tsx");
assert.doesNotMatch(stages, /\.limit\(300\)/, "Production stage pickers must not be capped at 300");
assert.match(stages, /fetchAllRows\(db\.from\("production_orders"\)/, "Production orders must page via fetchAllRows");
assert.match(stages, /fetchAllRows\(db\.from\("subcontract_jobs"\)/, "Subcontract jobs must page via fetchAllRows");

const timeline = read("src/modules/reports/MovementTimelinePage.tsx");
assert.doesNotMatch(timeline, /\.limit\(500\)/, "Movement timeline ranges must not carry a 500-row limit into fetchAllRows paging");

const settings = read("src/modules/settings/SettingsPage.tsx");
assert.doesNotMatch(settings, /\.limit\(500\)/, "Exchange rates must not be capped at the newest 500 rows");

const users = read("src/modules/users/UsersPage.tsx");
for (const table of ["profiles", "user_roles", "role_permissions", "user_branch_access", "user_module_access"]) {
  assert.match(users, new RegExp(`fetchAllRows\\(db\\.from\\("${table}"\\)`), `Users page ${table} must page via fetchAllRows, not a bare single query (1000-row cap)`);
}

const inventory = read("src/modules/inventory/InventoryPage.tsx");
assert.match(inventory, /fetchAllRows\(supabase\.from\("products"\)/, "Inventory products reference must page via fetchAllRows (1000-row cap)");
assert.match(inventory, /fetchAllRows\(supabase\.from\("warehouses"\)/, "Inventory warehouses reference must page via fetchAllRows (1000-row cap)");

const erp = read("src/lib/erp.ts");
assert.match(erp, /idsFingerprint/, "Cached chunk loader must fingerprint its id set");
assert.match(erp, /getOrLoadCached<T\[\]>\(`\$\{key\}:\$\{idsFingerprint\(ids\)\}`/, "Cached chunk key must include the id-set fingerprint");

const cache = read("src/lib/queryCache.ts");
assert.match(cache, /if \(!inFlight\.has\(key\)\) void revalidate\(key, loader, ttlMs\);/, "Stale hits must not spawn duplicate background revalidations");

for (const file of [
  "src/modules/trading/SalesInvoicePage.tsx",
  "src/modules/trading/SalesDeliveryPage.tsx",
  "src/modules/trading/PurchaseReceivingPage.tsx",
  "src/modules/trading/PurchaseInvoicePage.tsx",
  "src/modules/production/InternalProductionPage.tsx",
  "src/modules/production/SubcontractingPage.tsx",
]) {
  const source = read(file);
  assert.match(source, /from\("products"\)\.select\("[^"]*can_manufacture[^"]*can_purchase_ready[^"]*"\)/, `${file} products picker must use the union select (can_manufacture + can_purchase_ready)`);
}

const migration = read("supabase/migrations/20261216090000_perf_indexes_batch_a.sql");
for (const index of [
  "stock_movements_branch_date_idx",
  "stock_movements_branch_product_date_idx",
  "production_orders_branch_created_idx",
  "subcontract_jobs_branch_created_idx",
  "products_org_active_sku_idx",
  "documents_org_party_date_idx",
  "journals_description_prefix_idx",
]) {
  assert.match(migration, new RegExp(`create index if not exists ${index}`), `Migration must create ${index}`);
}

console.log("Perf batch A truncation/cache/index contracts passed.");
