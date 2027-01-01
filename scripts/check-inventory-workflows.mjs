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
const sourceFields = [
  "source_document_id",
  "purchase_receipt_id",
  "purchase_return_id",
  "sales_return_id",
  "transfer_id",
  "stock_count_id",
  "production_order_id",
  "production_receipt_id",
  "subcontract_job_id",
  "subcontract_job_receipt_id"
];
for (const field of sourceFields) {
  assert.ok(inventory.includes(field), "Stock ledger must load source reference: " + field);
}
assert.ok(
  inventory.includes('["purchase_receipts","receipt_number","purchase_receipt_id"') &&
  inventory.includes('["sales_returns","return_number","sales_return_id"') &&
  inventory.includes('["purchase_returns","return_number","purchase_return_id"') &&
  inventory.includes('["production_orders","order_number","production_order_id"') &&
  inventory.includes('["subcontract_jobs","job_number","subcontract_job_id"') &&
  inventory.includes("ensureMovementSourceLookups"),
  "Stock source lookup must cover purchasing, returns, internal production and subcontracting (scoped to ids referenced by the loaded movement page)"
);
assert.ok(
  inventory.includes("movementSources[m.id]||\"—\"") &&
  inventory.includes('ar?"المستند المصدر":"Source Document"') &&
  inventory.includes("variantMap.get(m.variant_id)") &&
  inventory.includes("Number(m.unit_cost||0)") &&
  inventory.includes('referenceLabel("salesReturn"') &&
  inventory.includes('referenceLabel("purchaseReturn"') &&
  inventory.includes('referenceLabel("production"') &&
  inventory.includes('referenceLabel("subcontract"'),
  "Movement ledger must display source document, garment variant and movement cost"
);
assert.ok(
  inventory.includes("movementSources[m.id]||\"\"") &&
  inventory.includes("const label=(movement.purchase_receipt_id") &&
  inventory.indexOf("sourceDocument?referenceLabel(sourceDocument.document_type===") > inventory.indexOf("movement.sales_return_id?referenceLabel("),
  "Movement ledger search must include source numbers and prefer the direct return reference over its originating invoice"
);

assert.ok(
  !/from\(["']stock_movements["']\)\s*\.(insert|update|upsert|delete)/.test(inventory),
  "The UI must not mutate the stock movement ledger directly"
);
assert.ok(
  inventory.includes('rpc("post_stock_count"'),
  "Count adjustments must be posted through the protected atomic database workflow"
);
assert.ok(inventory.includes("selectedMovementProduct") && inventory.includes("Item Movement Report"), "Inventory balances must open the selected item movement report");
assert.ok(inventory.includes("productMovementRows") && inventory.includes("running:previous+Number(m.quantity_in||0)-Number(m.quantity_out||0)"), "Item movement report must calculate a chronological running balance");
assert.ok(inventory.includes("productMovementTotals.incoming-productMovementTotals.outgoing"), "Item movement report must reconcile total inbound and outbound quantities");

const followUpLoadStart = inventory.indexOf("const [unitResult,variantResult,unitCatalogResult,transferLineResult,countLineResult,fifoResult]=await Promise.all([");
const followUpLoadEnd = inventory.indexOf("const sourceMap:Record<string,string>={};", followUpLoadStart);
assert.ok(followUpLoadStart >= 0 && followUpLoadEnd > followUpLoadStart, "Inventory follow-up reference loads must have one explicit parallel loading phase");
const followUpLoad = inventory.slice(followUpLoadStart, followUpLoadEnd);
for (const fragment of [
  'from("units_of_measure")',
  'from("stock_transfer_lines")',
  'from("stock_count_lines")',
  'rpc("inventory_fifo_aging"',
  "ensureMovementSourceLookups("
]) {
  assert.ok(followUpLoad.includes(fragment), "Independent inventory follow-up must remain in the parallel loading phase: " + fragment);
}
assert.ok(!followUpLoad.includes('const unitCatalogResult=await'), "Unit catalog must not become a sequential request after product-unit loading");

console.log("Inventory workflow contract checks passed: branch-scoped counts, RPC state transitions and ledger-only stock movements.");
console.log("Database RLS, concurrency, valuation and rollback acceptance tests remain mandatory before production.");

const valuation = readFileSync("supabase/migrations/20261205150314_inventory_valuation_view.sql", "utf8");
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
console.log("Inventory valuation contract checks passed. FIFO layer logic and UI wiring are contract-checked; live ledger acceptance remains pending because the current stock ledger is empty.");


const fifo = readFileSync("supabase/migrations/20261205172030_inventory_fifo_aging.sql", "utf8");
const fifoFix = readFileSync("supabase/migrations/20261205172154_fix_fifo_aging_output_name_ambiguity.sql", "utf8");
for (const fragment of [
  "inventory_fifo_aging",
  "sum(m.quantity_in) over",
  "sum(quantity_out)",
  "cumulative_in",
  "remaining_qty",
  "age_bucket",
  "security invoker",
  "private.has_any_permission"
]) {
  assert.ok(fifo.toLowerCase().includes(fragment.toLowerCase()), "Missing FIFO layer aging contract: " + fragment);
}
assert.ok(fifoFix.includes("m.warehouse_id") && fifoFix.includes("m.product_id"), "FIFO correction must qualify output-column names in grouped CTEs");
assert.ok(inventoryUi.includes('rpc("inventory_fifo_aging"'), "Inventory UI must load FIFO aging through the protected RPC");
assert.ok(inventoryUi.includes('tab==="fifo_aging"'), "Inventory UI must expose FIFO layer aging");
assert.ok(databaseTypes.includes("inventory_fifo_aging:"), "Generated types must include FIFO aging RPC");
console.log("FIFO inventory aging contract checks passed: layer consumption, aging buckets, protected RPC and UI integration.");

// Colour entry points must stay limited to items that actually track colours: an item without the
// flag has nothing to allocate or break down, so listing it only adds a dead row.
const allocationPanelUi = readFileSync("src/modules/inventory/ColorAllocationPanel.tsx", "utf8");
assert.ok(allocationPanelUi.includes(".filter(row => row.has_colors === true)"), "Allocation screen must list colour-tracked items only");
assert.ok(!allocationPanelUi.includes("item.has_colors === false"), "Allocation screen must not render a dead row for an untracked item");
assert.ok(inventoryUi.includes("colourTracked.has(x.product.id)"), "Balances must offer the colour breakdown only for a colour-tracked item");
assert.ok(inventoryUi.includes('select("id,sku,name_ar,name_en,product_kind,base_unit,barcode,has_colors")'), "Inventory product query must read has_colors");
console.log("Colour entry-point contract passed: the allocation list and the balance colour button exist only for colour-tracked items.");
