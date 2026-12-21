import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");
const staging = read("supabase/migrations/20261207210000_manager_import_manufacturing_cost_staging.sql");
const stageTrigger = read("supabase/migrations/20261207212000_manager_stage_manufacturing_invoice_lines.sql");
const costJournal = read("supabase/migrations/20261204122405_manufacturing_wip_accounting_posting.sql");
const rules = read("docs/OUTSOURCED_COST_AND_HOOK_SETTLEMENT_RULES_2026-12-21.md");
const componentReview = read("supabase/migrations/20261221085623_manager_manufacturing_cost_component_review.sql");
const intakePage = read("src/modules/settings/ManagerCsvIntake.tsx");

assert.match(staging, /unique index if not exists manager_import_manufacturing_cost_source_uq[\s\S]*?\(batch_id,source_row_number\)/i);
assert.match(staging, /review_status <> 'loaded'[\s\S]*?subcontract_job_cost_id is not null/i);
assert.match(stageTrigger, /'pending_review'/i);
assert.match(stageTrigger, /on conflict\(batch_id,source_row_number\) do nothing/i);
assert.match(costJournal, /create trigger post_subcontract_cost_journal after insert on public[\s\S]*?execute function private[\s\S]*post_subcontract_cost_journal/i);
assert.match(rules, /Dr 2210 \/ Cr the exact source expense account/i);
assert.match(rules, /Cr 7200 EGP 8,700 and Cr 6120 EGP 100/i);
assert.match(rules, /Cr purchase discount 4910 EGP 76/i);
assert.match(rules, /supplier AP remains equal to the source invoice journal/i);
assert.match(rules, /duplicate source-row replay produces zero additional financial or production records/i);
assert.match(rules, /Until operation-level cost linkage and source-row idempotency are implemented and tested in Test, keep stage-specific imports in review/i);
assert.match(rules, /commit cost rows, linked source identities, and clearing journals atomically/i);

assert.match(componentReview, /مصروفات شحن','خصومات المشتريات/);
assert.match(componentReview, /source_line_key/);
assert.match(componentReview, /source_journal_id is not null[\s\S]*?source_expense_account_id is not null[\s\S]*?production_operation_id is not null[\s\S]*?clearing_journal_id is not null/);
assert.match(componentReview, /duplicate_of_id/);
assert.match(componentReview, /get_manager_import_manufacturing_cost_review/);
assert.match(componentReview, /manager_source_allocation_key/);
assert.match(intakePage, /get_manager_import_manufacturing_cost_review/);
assert.match(intakePage, /Manufacturing cost invoice components/);
assert.match(intakePage, /This screen does not load or post costs/);
console.log("Manager manufacturing cost accounting gates passed: pending staging, source-row idempotency, WIP/accrual trigger, expense clearing, discount/freight separation, AP preservation, and atomic import requirements are documented and guarded.");
