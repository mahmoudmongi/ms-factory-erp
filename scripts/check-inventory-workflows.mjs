import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const inventory = readFileSync("src/modules/inventory/InventoryPage.tsx", "utf8");

// Stock counts must use database RPCs for all state transitions. The UI must
// never write directly to the immutable stock movement ledger.
for (const rpc of [
  "create_stock_count_draft",
  "add_stock_count_line",
  "update_stock_count_line",
  "cancel_stock_count",
  "post_stock_count"
]) {
  assert.ok(inventory.includes('rpc("' + rpc + '"'), "Missing stock count RPC integration: " + rpc);
}
assert.ok(
  inventory.includes('.from("stock_counts").select("id,count_number,count_date,warehouse_id,status,notes,journal_id").eq("branch_id",scope.branchId)'),
  "Stock counts must be read within the active branch"
);
assert.ok(
  inventory.includes('.from("stock_movements").select('),
  "Inventory balances and movement history must be based on the stock movement ledger"
);
assert.ok(
  !/from\(["']stock_movements["']\)\s*\.(insert|update|upsert|delete)/.test(inventory),
  "The UI must not mutate the stock movement ledger directly"
);
assert.ok(
  inventory.includes('rpc("post_stock_count"'),
  "Count adjustments must be posted through the protected atomic database workflow"
);
console.log("Inventory workflow contract checks passed: branch-scoped counts, RPC state transitions and ledger-only stock movements.");
console.log("Database RLS, concurrency, valuation and rollback acceptance tests remain mandatory before production.");

const valuation = readFileSync("supabase/migrations/20261205170000_inventory_valuation_view.sql", "utf8");
const inventoryUi = readFileSync("src/modules/inventory/InventoryPage.tsx", "utf8");
const databaseTypes = readFileSync("src/lib/database.types.ts", "utf8");
for (const fragment of [
  "public.inventory_valuation",
  "security_invoker = true",
  "sum(sm.quantity_in - sm.quantity_out)",
  "sum((sm.quantity_in - sm.quantity_out) * sm.unit_cost)",
  "average_unit_cost",
  "valuation_status",
  "stock_movements_valuation_idx"
]) {
  assert.ok(valuation.toLowerCase().includes(fragment.toLowerCase()), "Missing inventory valuation contract: " + fragment);
}
assert.ok(inventoryUi.includes('from("inventory_valuation")'), "Inventory UI must load valuation from the ledger-backed view");
assert.ok(inventoryUi.includes('tab==="valuation"'), "Inventory UI must expose the valuation screen");
assert.ok(inventoryUi.includes("average_unit_cost"), "Inventory UI must show average unit cost");
assert.ok(databaseTypes.includes("inventory_valuation:"), "Generated database types must include the inventory valuation view");
console.log("Inventory valuation contract checks passed. FIFO aging layers and external-custody valuation remain separate acceptance items.");
