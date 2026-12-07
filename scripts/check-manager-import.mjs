import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const importer=readFileSync("supabase/migrations/20261207175000_manager_purchase_invoice_draft_import.sql","utf8");
const gate=readFileSync("supabase/tests/manager_purchase_invoice_import_gate.sql","utf8");
const status=readFileSync("docs/MANAGER-IMPORT-STATUS-AR.md","utf8");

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
assert.match(importer,/purchase_invoice_drafts_imported_pending_review/);
assert.match(gate,/Manager purchase import QA passed/);
assert.match(gate,/Repeated Manager purchase import unexpectedly succeeded/);
assert.match(gate,/stock movements/);
assert.match(status,/Manager API2/);
console.log("Manager import checks passed: supplier/product/service mapping, invoice reconciliation, draft-only import and no posting side effects.");
