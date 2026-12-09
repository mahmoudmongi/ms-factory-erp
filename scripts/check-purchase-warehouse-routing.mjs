import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");
const migration = read("supabase/migrations/20261208061642_purchase_invoice_warehouse_type_guard.sql");
const page = read("src/modules/trading/PurchaseInvoicePage.tsx");
const packageJson = JSON.parse(read("package.json"));

assert.match(migration, /create or replace function private\.enforce_purchase_invoice_warehouse_type/i);
assert.match(migration, /when 'raw_material' then 'raw_materials'/i);
assert.match(migration, /when 'purchased_good' then 'purchased_goods'/i);
assert.match(migration, /when 'finished_good' then 'finished_goods'/i);
assert.match(migration, /before update of warehouse_id on public\.purchase_invoices/i);
assert.match(migration, /before insert on public\.stock_movements/i);
assert.match(migration, /purchase invoice warehouse type does not match/i);

assert.match(page, /"product_kind"/);
assert.match(page, /"warehouse_type"/);
assert.match(page, /expectedWarehouseType/);
assert.match(page, /oneStepWarehouseTypeConflict/);
assert.match(page, /selectedInvoiceWarehouseOptions/);
assert.match(page, /const warehouseProducts=products\.filter\(product=>expectedWarehouseType\(product\.product_kind\)===selectedOneStepWarehouse\?\.warehouse_type\)/);
assert.doesNotMatch(page, /const warehouseProducts=products\.filter\(product=>\(product\.default_warehouse_id===oneStepDraft\.warehouse_id/);
assert.match(page, /set_purchase_invoice_draft_warehouse/);
assert.match(page, /setOneStepDraft\(v=>\(\{\.\.\.v,currency_code:v\.currency_code\|\|baseCurrency/);
assert.doesNotMatch(page, /warehouse_id:v\.warehouse_id\s*\|\|\s*\(w\.data\?\.\[0\]\?\.id/);

assert.match(packageJson.scripts["check:all"], /check:purchase-warehouse-routing/);
assert.ok(packageJson.scripts["check:purchase-warehouse-routing"]);

console.log("Purchase warehouse routing checks passed: RAW/PUR/FG type mapping, explicit selection, mixed-invoice hold and database posting guard.");
