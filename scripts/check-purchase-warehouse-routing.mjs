import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");
const migration = read("supabase/migrations/20261208061642_purchase_invoice_warehouse_type_guard.sql");
const page = read("src/modules/trading/PurchaseInvoicePage.tsx");
const dualSourceMigration = read("supabase/migrations/20261209120000_allow_finished_goods_in_purchased_warehouse.sql");
const anyWarehouseMigration = read("supabase/migrations/20261209130000_purchase_invoice_any_active_warehouse.sql");
const packageJson = JSON.parse(read("package.json"));

assert.match(migration, /create or replace function private\.enforce_purchase_invoice_warehouse_type/i);
assert.match(migration, /when 'raw_material' then 'raw_materials'/i);
assert.match(migration, /when 'purchased_good' then 'purchased_goods'/i);
assert.match(migration, /when 'finished_good' then 'finished_goods'/i);
assert.match(migration, /before update of warehouse_id on public\.purchase_invoices/i);
assert.match(migration, /before insert on public\.stock_movements/i);
assert.match(migration, /purchase invoice warehouse type does not match/i);

// Latest rule (owner decision): a purchase invoice may be received into ANY
// active warehouse the user chooses — raw materials into RAW, purchased goods
// into PUR, a finished_good bought ready-made into PUR/FG/anywhere, and mixed
// invoices into a single warehouse without splitting. The database guard now
// only enforces an existing active warehouse; product kind still drives
// inventory accounting.
assert.match(anyWarehouseMigration, /create or replace function private\.enforce_purchase_invoice_warehouse_type/i, "Latest migration must redefine the purchase warehouse guard");
assert.match(anyWarehouseMigration, /from public\.warehouses w\s+where w\.id = v_warehouse_id and w\.is_active/i, "Guard must only require an existing active warehouse");
assert.match(anyWarehouseMigration, /Purchase invoice requires an active warehouse/, "Guard error must stay the active-warehouse requirement");
assert.doesNotMatch(anyWarehouseMigration, /does not match its product kinds/i, "Kind-to-warehouse-type restriction must be removed from the guard");
assert.doesNotMatch(anyWarehouseMigration, /p\.product_kind/i, "Guard must no longer inspect product kinds");
assert.doesNotMatch(anyWarehouseMigration, /Selected item kind does not match the invoice warehouse type/, "Draft line RPC must no longer reject items by warehouse type");
assert.match(dualSourceMigration, /when p\.product_kind = 'finished_good' then v_warehouse_type in \('finished_goods', 'purchased_goods'\)/i, "Historical dual-source migration stays on record");

assert.match(page, /"product_kind"/);
assert.match(page, /"warehouse_type"/);
assert.match(page, /allowedWarehouseTypes/, "Kind mapping survives only as the pre-fill suggestion");
assert.match(page, /finished_good"\?\["finished_goods","purchased_goods"\]/, "Suggestion mapping must still treat finished_good as usually FG or PUR");
assert.doesNotMatch(page, /oneStepWarehouseTypeConflict/, "One-step form must not block mixed kinds");
assert.doesNotMatch(page, /oneStepWarehouseValid/, "One-step form must not gate saving on warehouse-type validity");
assert.doesNotMatch(page, /warehouseMismatch/, "Draft lines must not warn about or block on kind-vs-warehouse mismatch");
assert.match(page, /selectedInvoiceWarehouseOptions/);
assert.match(page, /const selectedInvoiceWarehouseOptions=warehouses;/, "Purchase draft detail must list ALL warehouses for free choice");
assert.match(page, /const warehouseProducts=products\.filter\(p=>p\.can_purchase_ready!==false\);/, "One-step item candidates must be every purchasable product regardless of the selected warehouse (explicit can_purchase_ready=false excluded by product classification)");
assert.match(page, /options=\{warehouses\.map\(w=>\(\{id:w\.id/, "One-step warehouse picker must list ALL warehouses");
assert.doesNotMatch(page, /const warehouseProducts=products\.filter\(product=>\(product\.default_warehouse_id===oneStepDraft\.warehouse_id/);
assert.match(page, /set_purchase_invoice_draft_warehouse/);
assert.doesNotMatch(page, /currency_code:v\.currency_code\|\|baseCurrency/, "Currency must start empty with no prefill (audit item 3: no default values)");
assert.doesNotMatch(page, /warehouse_id:v\.warehouse_id\s*\|\|\s*\(w\.data\?\.\[0\]\?\.id/);
// Suggestion auto-fill (never a restriction): when lines leave exactly ONE
// usually-matching warehouse, pre-select / auto-assign it; the user can still
// pick any other warehouse, and mixed-kind invoices simply get no suggestion.
assert.match(page, /selectedInvoiceOnlyEligibleWarehouse/, "Purchase draft detail must pre-select the single usually-matching warehouse as a suggestion");
assert.match(page, /options\.length===1\?options\[0\]:null/, "Detail suggestion must fire only when exactly one warehouse usually matches");
assert.match(page, /if\(!oneStepEligibleWarehouseTypes\.length\)return;/, "One-step suggestion must stay silent when lines share no usual warehouse");
assert.match(page, /options\.length===1&&oneStepDraft\.warehouse_id!==options\[0\]\.id/, "One-step auto-fill must fire only when exactly one warehouse of the expected type exists");
assert.match(page, /async function assignOnlyEligibleWarehouse\(id:string,sourceLines:InvoiceLine\[\]\)/, "Purchase posting must auto-assign the single suggested warehouse before posting");
assert.match(page, /const effectiveWarehouse=pickedWarehouse\|\|await assignOnlyEligibleWarehouse\(id,sourceLines\);/, "Purchase post must persist the warehouse picked in the open detail, else auto-assign only the single suggested warehouse, and use its id as the effective warehouse");
assert.match(page, /if\(!effectiveWarehouse\)\{setError\(ar\?"اختر مخزن الاستلام/, "Purchase post must stop with a clear Arabic instruction when the draft has no warehouse instead of failing inside post_purchase_invoice");
assert.match(page, /const \{error\}=await supabase\.rpc\("post_purchase_invoice"/, "Purchase post must call post_purchase_invoice only after a warehouse is effective");
assert.match(page, /set_purchase_invoice_draft_warehouse",\{p_invoice_id:id,p_warehouse_id:options\[0\]\.id\}/, "Purchase auto-assign must persist via set_purchase_invoice_draft_warehouse with the single suggested warehouse");
assert.match(page, /async function persistDraftLineQuantitiesBeforePost\(id:string,sourceLines:InvoiceLine\[\]\)/, "Purchase post must persist draft line quantities before posting (imported drafts carry NULL received/accepted/rejected)");
assert.ok(page.indexOf("await persistDraftLineQuantitiesBeforePost(id,sourceLines);") < page.indexOf('rpc("post_purchase_invoice"'), "Line quantities must be persisted before post_purchase_invoice is called");
assert.match(page, /line\.accepted_quantity==null\?String\(line\.quantity\)/, "Register posting must default NULL accepted quantity to the line quantity (the editor's visible default)");

assert.match(packageJson.scripts["check:all"], /check:purchase-warehouse-routing/);
assert.ok(packageJson.scripts["check:purchase-warehouse-routing"]);

console.log("Purchase warehouse checks passed: ANY active warehouse selectable in detail and one-step forms, all products listed, no kind-mismatch blocks, suggestion auto-fill retained, DB guard requires only an active warehouse.");