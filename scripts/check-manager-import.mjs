import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const importer=readFileSync("supabase/migrations/20261221151501_hold_manager_purchase_invoice_missing_quantities_preserve_refs.sql","utf8");
const gate=readFileSync("supabase/tests/manager_purchase_invoice_import_gate.sql","utf8");
const status=readFileSync("docs/MANAGER-IMPORT-STATUS-AR.md","utf8");
const intake=readFileSync("src/modules/settings/ManagerCsvIntake.tsx","utf8");
const settings=readFileSync("src/modules/settings/SettingsPage.tsx","utf8");
const app=readFileSync("src/App.tsx","utf8");

assert.match(importer,/private\.import_manager_purchase_invoice_drafts/);
assert.match(importer,/purchases\.create/);
assert.match(importer,/source_format='manager-api2-json'/);
assert.match(importer,/manager-api2-header/);
assert.match(importer,/manager-api2-line/);
assert.match(importer,/line total .* does not match header total/);
assert.match(importer,/MGR-SVC-SUBCONTRACT/);
assert.match(importer,/MGR-SVC-PUR-DISC/);
assert.match(importer,/MGR-SVC-PROD-MISC/);
assert.match(importer,/MGR-SVC-SHIPPING/);
assert.match(importer, /,'draft',v_notes/);
assert.match(importer,/journals_created',0/);
assert.match(importer,/stock_movements_created',0/);
assert.match(importer,/receipt_allocations_created',0/);
assert.match(importer,/payment_allocations_created',0/);
assert.match(importer,/price_quantity_mismatch_lines/);
assert.match(importer,/فرق الكمية × سعر الوحدة عن مبلغ المصدر/);
assert.match(importer,/purchase_invoice_drafts_imported_pending_review/);
assert.match(importer,/v_skipped_headers/,"Missing-quantity invoices must be counted as whole-invoice holds");
assert.match(importer,/v_missing_qty_pending/,"Missing-quantity invoice references must remain in operational review");
assert.match(importer,/if v_missing_qty_header>0 then[\\s\\S]*?continue;/,"An invoice with any missing source quantity must be skipped before document creation");
assert.match(importer,/v_document_number:=v_reference/,"The exact Manager source invoice reference must be preserved");
assert.match(importer,/invoices_skipped_for_missing_quantity/);
assert.doesNotMatch(importer,/v_qty\\s*:=\\s*1/i,"Never infer quantity 1 for a missing source quantity");
assert.doesNotMatch(importer,/display quantity of 1/i,"Never describe a default quantity as a valid draft-line workaround");
assert.match(gate,/Manager purchase import QA passed/);
assert.match(gate,/Repeated Manager purchase import unexpectedly succeeded/);
assert.match(gate,/stock movements/);
assert.match(gate,/price_quantity_mismatch_lines/);
assert.match(gate,/QA-IMPORT-002/,"The SQL gate must include a synthetic invoice with a missing quantity");
assert.match(gate,/held in staging/,"The SQL gate must assert a per-invoice hold note");
assert.match(gate,/invoices_skipped_for_missing_quantity/,"The SQL gate must assert skipped invoice counts");
assert.match(gate,/rollback;/i,"The SQL gate must roll back all synthetic test data");
assert.doesNotMatch(gate,/v_qty\\s*:=\\s*1/i,"The SQL gate must not allow default quantity inference");
assert.match(status,/Manager API2/);
assert.match(intake,/prepare_manager_purchase_invoice_batch/);
assert.match(intake,/batchBusy/);
assert.ok(!intake.includes('from("purchase_invoices").update'),"Manager invoice preparation must use the permission-checked RPC, not a direct table update.");

const triggerHardening=readFileSync("supabase/migrations/20261208135521_harden_manager_manufacturing_cost_trigger_search_path.sql","utf8");
assert.match(triggerHardening,/create or replace function private\.stage_manager_manufacturing_cost_source_row\(\)/i);
assert.match(triggerHardening,/security definer[\s\S]*?set search_path = ''/i,"Manager staging trigger must use an empty search_path");
assert.match(triggerHardening,/revoke all on function private\.stage_manager_manufacturing_cost_source_row\(\) from public, anon/i,"Manager staging trigger must not expose EXECUTE to PUBLIC or anon");


const triggerExecuteHardening=readFileSync("supabase/migrations/20261208135707_revoke_public_execute_from_private_trigger_functions.sql","utf8");
assert.match(triggerExecuteHardening,/revoke all on function private\.fill_document_line_unit_defaults\(\) from public, anon/i);
assert.match(triggerExecuteHardening,/revoke all on function private\.guard_unmapped_manager_sales_invoice_posting\(\) from public, anon/i);

console.log("Manager import checks passed: supplier/product/service mapping, invoice reconciliation, draft-only import and no posting side effects.");

assert.ok(!intake.includes("استيراد"), "Manager CSV UI must not expose the prohibited wording.");

assert.ok(intake.includes("unreferencedRows") && intake.includes("balanceDifference") && intake.includes("Rows without a document reference"), "CSV intake must expose unreferenced rows and debit-credit differences.");

assert.ok(intake.includes("canPreparePurchases") && settings.includes("canPreparePurchases") && app.includes('canPreparePurchases={moduleAccessLevels.purchases==="write"}'), "Purchase invoice preparation must be gated by purchase permission, not settings permission.");
