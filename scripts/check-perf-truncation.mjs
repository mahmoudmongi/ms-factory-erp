import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

// Perf batch A (2026-12-16 conflict audit C1/C2/C5): registers must never be
// silently truncated by a bare .limit() or the PostgREST 1000-row cap, cached
// chunk keys must be bound to their id set, and shared product pickers must
// fetch one union column shape so first-loader-wins cannot shrink a picker.
const read = (p) => readFileSync(p, "utf8");

const trading = read("src/modules/trading/TradingPage.tsx");
assert.doesNotMatch(trading, /\.limit\(200\)/, "Trading orders register must not be capped at 200 (older orders vanish from search)");
assert.match(trading, /rpc\("trade_order_register_page"/, "Trading orders must use server-side pagination and aggregate totals (not download full history)");
assert.doesNotMatch(trading, /fetchAllRows\(supabase\.from\("documents"\)/, "Trading orders must not fetch the complete document history");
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
assert.doesNotMatch(users, /from\("role_permissions"\)/, "Users page must not load the role-permission matrix when role inheritance is preserved server-side.");
for (const table of ["profiles", "user_roles", "user_branch_access", "user_module_access"]) {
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

const c3Migration = read("supabase/migrations/20261218090000_server_aggregation_c3.sql");
const drilldown = read("src/modules/dashboard/dashboardDrilldown.ts");
assert.match(drilldown, /rpc\("dashboard_drilldown_display"/, "Drilldowns must use the server display service");
assert.doesNotMatch(drilldown, /\.reduce\(/, "Drilldowns must not aggregate in the browser");
assert.doesNotMatch(drilldown, /from\("document_lines"\)/, "Dashboard drilldowns must not download document_lines to aggregate invoice totals in the browser");
assert.match(c3Migration, /create or replace function public\.dashboard_invoice_list\([\s\S]*?security invoker set search_path = ''/, "dashboard_invoice_list must be security invoker with pinned search_path");
assert.match(c3Migration, /create or replace function public\.report_movement_timeline\([\s\S]*?security invoker set search_path = ''/, "report_movement_timeline must be security invoker with pinned search_path");
assert.match(drilldown, /p_from:ctx\.from\|\|null,p_to:ctx\.to\|\|null/, "Drilldowns must pass the selected period");
assert.match(timeline, /fetchAllRpc<any>\(\(\) => db\.rpc\("report_movement_timeline",\s*\{[\s\S]*?p_branch_id: scope\.branchId,\s*p_from: dateRange\.from \|\| null,\s*p_to: dateRange\.to \|\| null,/, "Movement timeline must load merged rows from the branch/date-scoped report_movement_timeline RPC");
assert.doesNotMatch(timeline, /db\.from\("document_lines"\)\.select\("document_id,line_total"\)\.in\("document_id", part\)/, "Movement timeline must not download document lines per chunk to aggregate invoice totals");
assert.match(c3Migration, /revoke all on function public\.report_movement_timeline\(uuid, date, date\) from public, anon;/, "Movement timeline RPC must not be callable by anon");
assert.match(c3Migration, /grant execute on function public\.dashboard_invoice_list\(uuid, text, text, date, date\) to authenticated;/, "dashboard_invoice_list must be executable by authenticated only");

// C4: realtime storm control publishes one coalesced event per burst and
// forwards record ids, with debounce + max wait + minimum interval.
const realtime = read("src/lib/realtime.ts");
assert.match(realtime, /const REALTIME_BATCH_WINDOW_MS = 80;/, "Realtime bursts must be buffered in a short coalescing window");
assert.match(realtime, /recordIds,/, "Coalesced realtime events must carry changed record ids for delta-aware consumers");
assert.match(realtime, /const maxWaitLeft = Math\.max\(0, 700 - \(now - burstStartedAt\)\);/, "Realtime refresh debounce must be bounded by a max wait");
assert.match(realtime, /const minIntervalLeft = Math\.max\(0, 500 - sinceLastRun\);/, "Realtime refreshes must be spaced by a minimum interval");

console.log("Perf batch A truncation/cache/index contracts passed.");