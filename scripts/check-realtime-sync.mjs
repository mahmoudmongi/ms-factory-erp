import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const helper = read("../src/lib/realtime.ts");
const app = read("../src/App.tsx");
const migrationDir = join(process.cwd(), "supabase", "migrations");

assert.match(helper, /\.channel\(\`ms-erp-branch:/);
assert.match(helper, /event: "\*", schema: "public", table, filter: \`branch_id=eq\./);
assert.match(helper, /publishErpRealtimeChange/);
assert.match(helper, /client\.removeChannel\(channel\)/);
assert.match(helper, /detail\.branchId !== localStorage\.getItem\("ms-factory-active-branch"\)/);
assert.match(helper, /setTimeout\(\(\) => \{/);
assert.match(helper, /const REALTIME_BATCH_WINDOW_MS = 80/);
assert.match(helper, /publishErpRealtimeChange\(\{[\s\S]*?tables,[\s\S]*?recordIds,/, "Realtime publication must coalesce a burst into one event carrying all changed tables and row ids.");
assert.ok(helper.includes("payload.new?.id || payload.old?.id"), "Realtime subscription must forward the changed row id for delta-aware consumers.");
assert.ok(helper.includes("700 - (now - burstStartedAt)") && helper.includes("500 - sinceLastRun"), "Realtime refresh must bound debounce with a max wait and a minimum spacing between module reloads.");
assert.ok(helper.includes("detail.tables?.length ? detail.tables : [detail.table]"), "Modules must match relevance against every table in a coalesced batch.");
assert.match(app, /subscribeToBranchRealtime\(supabase, activeBranchId/);

const helperBlock = helper.match(/const branchScopedTables = \[([\s\S]*?)\] as const;/)?.[1];
assert.ok(helperBlock, "branch-scoped table list must exist");
const publishedTables = new Set();
for (const file of readdirSync(migrationDir).filter((name) => name.endsWith(".sql"))) {
  const sql = readFileSync(join(migrationDir, file), "utf8");
  if (!sql.includes("alter publication supabase_realtime add table")) continue;
  for (const block of sql.matchAll(/array\[([\s\S]*?)\]/g)) {
    for (const name of block[1].matchAll(/'([a-z_]+)'/g)) publishedTables.add(name[1]);
  }
}
assert.ok(publishedTables.size > 0, "publication migration table list must exist");
const helperTables = [...helperBlock.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).sort();
const migrationTables = [...publishedTables].sort();
assert.deepEqual(helperTables, migrationTables, "client subscriptions and publication migration must target the same tables");
assert.equal(new Set(helperTables).size, helperTables.length, "Realtime table list must not contain duplicates");

const modules = [
  "../src/modules/trading/SalesInvoicePage.tsx",
  "../src/modules/trading/PurchaseInvoicePage.tsx",
  "../src/modules/trading/ReturnsPage.tsx",
  "../src/modules/dashboard/DashboardPage.tsx",
  "../src/modules/warehouses/WarehousesPage.tsx",
  "../src/modules/parties/PartiesPage.tsx",
  "../src/modules/accounting/AccountingPage.tsx",
  "../src/modules/treasury/TreasuryPage.tsx",
  "../src/modules/inventory/InventoryPage.tsx",
  "../src/modules/products/ProductsPage.tsx",
  "../src/modules/reports/ReportsPage.tsx",
  "../src/modules/production/ProductionStagesPage.tsx",
  "../src/modules/production/InternalProductionPage.tsx",
  "../src/modules/production/SubcontractingPage.tsx",
  "../src/modules/hr/HRPage.tsx",
];
for (const path of modules) {
  assert.match(read(path), /useErpRealtimeRefresh\(/, `missing realtime refresh integration: ${path}`);
}

console.log(`Realtime synchronization contract passed: ${helperTables.length} branch-scoped tables and ${modules.length} modules.`);
