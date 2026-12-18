import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const migration = read("../supabase/migrations/20261205232145_true_direct_invoice_workflows.sql");
const sales = read("../src/modules/trading/SalesInvoicePage.tsx");
const purchase = read("../src/modules/trading/PurchaseInvoicePage.tsx");
const returns = read("../src/modules/trading/ReturnsPage.tsx");
const inventory = read("../src/modules/inventory/InventoryPage.tsx");
const types = read("../src/lib/database.types.ts");

for (const name of [
  "create_sales_invoice_one_step_impl",
  "create_purchase_invoice_one_step_impl",
  "post_sales_invoice_impl",
  "post_purchase_invoice_impl",
  "create_sales_return_draft_impl",
  "create_purchase_return_draft_impl",
]) {
  assert.ok(migration.includes("create or replace function private."+name+"("), "missing "+name);
}
assert.doesNotMatch(migration, /create_draft_trade_document|create_sales_delivery_draft_impl|create_purchase_receipt_draft_impl/i,
  "direct invoice RPCs must not create hidden orders, deliveries or receipts");
assert.match(migration, /alter column sales_order_id drop not null/i);
assert.match(migration, /alter column purchase_order_id drop not null/i);
assert.match(migration, /alter column delivery_line_id drop not null/i);
assert.match(migration, /alter column receipt_line_id drop not null/i);
assert.match(migration, /warehouse_id uuid references public\.warehouses/i);
assert.match(migration, /received_quantity numeric/i);
assert.match(migration, /accepted_quantity numeric/i);
assert.match(migration, /rejected_quantity numeric/i);
assert.match(migration, /received_quantity = accepted_quantity \+ rejected_quantity/i);
assert.match(migration, /'sales_invoice',0,v_row\.quantity,v_cost/i);
assert.match(migration, /'purchase_invoice',\s*v_row\.quantity\*v_row\.conversion_to_base,0/i);
assert.match(migration, /pg_advisory_xact_lock\(hashtextextended\(v_lock_key,0\)\)/);
assert.match(migration, /for update/);
assert.match(migration, /create or replace view public\.sales_returnable_allocations\s+with \(security_invoker=true\)/i);
assert.match(migration, /create or replace view public\.purchase_returnable_allocations\s+with \(security_invoker=true\)/i);
assert.match(migration, /si\.sales_order_id is null and a\.delivery_line_id is null/i);
assert.match(migration, /pi\.purchase_order_id is null and a\.receipt_line_id is null/i);
assert.doesNotMatch(migration, /set search_path = public, private/i, "security definer functions must use an empty search_path");

assert.match(sales, /without a sales order or delivery note/i);
// Single-warehouse auto-fill for sales drafts (Manager imports live in a
// one-warehouse-per-type setup): pre-select / auto-assign the warehouse only
// when lines imply one type and exactly one warehouse of it exists.
assert.match(sales, /selectedInvoiceOnlyEligibleWarehouse/, "Sales draft detail must derive the single eligible warehouse option");
assert.match(sales, /options\.length===1\?options\[0\]:null/, "Sales auto-select must fire only when exactly one warehouse of the implied type exists");
assert.match(sales, /async function assignOnlyEligibleWarehouse\(id:string,existingWarehouse:string\|null,lines:InvoiceLine\[\]\)/, "Sales posting must auto-assign the only eligible warehouse before posting (lines passed explicitly so a register-row post can fetch the invoice's lines on demand)");
assert.match(sales, /const effectiveWarehouse=pickedWarehouse\|\|await assignOnlyEligibleWarehouse\(id,existingWarehouse,lines\);/, "Sales post must persist the warehouse picked in the open detail, else auto-assign only the single eligible warehouse, and use its id as the effective warehouse");
assert.match(sales, /if\(!effectiveWarehouse\)\{setError\(ar\?"اختر مخزن الصرف/, "Sales post must stop with a clear Arabic instruction when the draft has no warehouse instead of failing inside post_sales_invoice");
assert.match(sales, /const \{error\}=await supabase\.rpc\("post_sales_invoice"/, "Sales post must call post_sales_invoice only after a warehouse is effective");
assert.match(sales, /set_sales_invoice_draft_warehouse",\{p_invoice_id:id,p_warehouse_id:options\[0\]\.id\}/, "Sales auto-assign must persist via set_sales_invoice_draft_warehouse with the single eligible warehouse");
assert.match(sales, /finished_good"\?\["finished_goods","purchased_goods"\]/, "Sales must treat finished_good stock as eligible in both FG and PUR warehouses (manufactured vs bought ready-made)");
assert.match(purchase, /without a purchase order or receipt/i);
assert.match(purchase, /received_quantity.*accepted_quantity.*rejected_quantity/);
assert.match(purchase, /line\.received_quantity\?\?line\.quantity/);
assert.match(purchase, /line\.accepted_quantity\?\?line\.quantity/);
assert.match(purchase, /line\.rejected_quantity\?\?0/);
assert.match(returns, /sales_returnable_allocations/);
assert.match(returns, /purchase_returnable_allocations/);
assert.match(inventory, /sourceDocument\.document_type==="sales_invoice"/);
assert.match(inventory, /sourceDocument\.document_type==="purchase_invoice"/);

assert.match(types, /sales_order_id: string \| null/);
assert.match(types, /purchase_order_id: string \| null/);
assert.match(types, /delivery_line_id: string \| null/);
assert.match(types, /receipt_line_id: string \| null/);
assert.match(types, /received_quantity: number \| null/);

console.log("Direct invoice workflow contract passed: direct posting, stock valuation, returns, rejected quantities and legacy compatibility.");
