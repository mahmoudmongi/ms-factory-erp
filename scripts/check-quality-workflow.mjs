import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const migration = readFileSync("supabase/migrations/20261207061413_quality_inspection_rework_gate.sql", "utf8");
const grants = readFileSync("supabase/migrations/20261207061442_quality_rpc_authenticated_execute.sql", "utf8");
const gate = readFileSync("supabase/migrations/20261207061902_quality_gate_source_permission.sql", "utf8");
const reservation = readFileSync("supabase/migrations/20261207061957_quality_inspection_quantity_reservation.sql", "utf8");
const catalog = readFileSync("supabase/migrations/20261207062057_quality_defect_code_catalog_rpc.sql", "utf8");
const indexes = readFileSync("supabase/migrations/20261207062330_quality_foreign_key_indexes.sql", "utf8");
const cancellation = readFileSync("supabase/migrations/20261207062446_quality_draft_inspection_cancellation.sql", "utf8");
const page = readFileSync("src/modules/production/QualityPage.tsx", "utf8");
const production = readFileSync("src/modules/production/ProductionPage.tsx", "utf8");
const app = readFileSync("src/App.tsx", "utf8");

for (const table of ["quality_defect_codes","quality_inspections","quality_inspection_defects","quality_dispositions","production_rework_orders","quality_receipt_links"]) {
  assert.match(migration, new RegExp("create table public\\." + table + "\\b"), table + " table must exist");
  assert.match(migration, new RegExp("alter table public\\." + table + " enable row level security"), table + " must enable RLS");
}
assert.match(migration, /accepted.*rework.*scrapped/s);
assert.match(migration, /p_accepted\+p_rework\+p_scrapped<>i\.presented_quantity/);
assert.match(migration, /inspection_type='reinspection'/);
assert.match(migration, /rw\.status='completed'/);
assert.match(migration, /quality_inspection_for_receipt/);
assert.match(migration, /A finalized quality inspection matching accepted and scrapped quantities is required/);
assert.match(migration, /quality_receipt_links/);
assert.match(grants, /to authenticated/);
assert.match(gate, /private\.has_permission\('production\.manage'/);
assert.match(gate, /private\.has_permission\('subcontracting\.manage'/);
assert.match(reservation, /quality_inspections_quantity_guard/);
assert.match(reservation, /v_planned-v_received-v_reserved/);
assert.match(catalog, /create_quality_defect_code/);
assert.match(catalog, /deactivate_quality_defect_code/);
assert.match(indexes, /quality_rework_source_inspection_idx/);
assert.match(indexes, /quality_inspections_org_idx/);
assert.match(page, /create_quality_inspection/);
assert.match(page, /finalize_quality_inspection/);
assert.match(page, /complete_quality_rework/);
assert.match(page, /cancel_quality_inspection/);
assert.ok(cancellation.includes("reinspection_id=null"));
assert.ok(cancellation.includes("cancelled"));
assert.match(migration, /quality_receipt_links/);
assert.match(page, /saveDefectCode/);
assert.match(page, /deactivateDefectCode/);
assert.match(page, /Add another defect/);
assert.match(page, /At receipt, enter accepted \+ scrapped quantities only/);
assert.match(page, /quality_dispositions/);
assert.match(page, /reinspection_id/);
assert.match(page, /accepted.*rework.*scrapped/s);
assert.match(page, /canWrite/);
assert.match(page, /Read-only access/);
assert.match(page, /الجودة وإعادة التشغيل/);
assert.match(page, /Quality Inspection & Rework/);
assert.match(production, /kind==="quality"/);
assert.match(app, /productionTab==="quality"/);
assert.match(app, /Quality & Rework/);

console.log("Quality workflow contract passed: RLS tables, exact disposition reconciliation, reinspection, rework completion, receipt gate, permissions and bilingual UI.");
