import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");
const page = read("src/modules/production/SubcontractingPage.tsx");
const jobsMigration = read("supabase/migrations/20261204121912_secure_subcontracting_workflow.sql");
const custodyMigration = read("supabase/migrations/20261204202540_subcontract_operation_custody_ledger.sql");
const partialReceiptsMigration = read("supabase/migrations/20261204203652_subcontract_partial_output_receipts.sql");
const searchPathMigration = read("supabase/migrations/20261208062931_secure_subcontract_workflow_search_path.sql");
const externalOperationsMigration = read("supabase/migrations/20261204202536_subcontract_job_external_operations.sql");
const dropUsageMigration = read("supabase/migrations/20261217110000_drop_legacy_material_usage_rpcs.sql");

assert.match(page, /import \{[^}]*PackageCheck[^}]*\} from "lucide-react"/, "Subcontracting page icons must be explicitly imported.");
assert.doesNotMatch(page, /\bClipboardCheck\b/, "Subcontracting page must not render an unbound ClipboardCheck icon.");
assert.match(page, /\[reworkMaterials,setReworkMaterials\]=useState<ReworkMaterial\[\]>\(\[\]\)/, "Subcontracting rework material state must be declared before its cost helpers.");
assert.match(page, /const jobReworkValue=\(id:string\)=>reworkMaterials\.filter\(x=>x\.source_id===id\)/, "Subcontracting rework cost aggregation must read the declared rework material state.");
assert.match(page, /legacyUnposted=receiptRows\.length===0&&Number\(j\.received_quantity\)>0/);
assert.match(page, /no stock receipt is recorded; inventory remains unchanged/i);
assert.match(page, /mats\.some\(m=>Number\(m\.sent_quantity\)<Number\(m\.planned_quantity\)\)/);
assert.match(page, /dispatch_subcontract_materials/);
assert.match(page, /receive_subcontract_output/);
assert.doesNotMatch(page, /record_subcontract_material_usage/, "Subcontracting UI must no longer require manual material usage recording (dispatched cloth is fully consumed and capitalized on receipt)");

assert.match(jobsMigration, /where subcontract_job_id=p_job_id and sent_quantity<planned_quantity for update loop/i);
assert.match(jobsMigration, /for update/i);
assert.match(jobsMigration, /sent_quantity=sent_quantity\+v_qty/i);
assert.match(partialReceiptsMigration, /v_already_received\+p_received_quantity>v_job\.planned_quantity/i);
assert.match(jobsMigration, /check\(consumed_quantity\+returned_quantity\+waste_quantity<=sent_quantity\)/i);

assert.match(externalOperationsMigration, /production_operations_single_parent_check/i);
assert.match(externalOperationsMigration, /subcontract_job_id/);
assert.match(custodyMigration, /operation_transaction_id uuid not null unique/i);
assert.match(custodyMigration, /movement_type text not null check \(movement_type in \('dispatch','receipt'\)\)/i);

assert.match(searchPathMigration, /alter function private\.dispatch_subcontract_materials_impl\(uuid, uuid\)\s+set search_path = ''/i);
assert.match(searchPathMigration, /alter function private\.receive_subcontract_output_impl\(/i);
assert.match(dropUsageMigration, /drop function if exists public\.record_subcontract_material_usage\(uuid,jsonb\)/i);
assert.match(dropUsageMigration, /drop function if exists private\.record_subcontract_material_usage_impl\(uuid,jsonb\)/i);

console.log("Subcontracting checks passed: legacy acceptances stay unposted, dispatch is bounded by unsent materials, receipts cannot exceed planned output, and custody transactions are uniquely linked.");
