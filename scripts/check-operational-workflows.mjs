import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const treasury = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");

// Bank reconciliation must only offer posted entries for the same bank,
// currency and statement cutoff; draft/unposted items are never matchable.
assert.ok(
  treasury.includes('v.status==="posted"&&v.bank_account_id===activeRecon?.bank_account_id&&v.currency_code===reconBank?.currency_code&&v.document_date<=(activeRecon?.statement_date||"")'),
  "Reconciliation candidates must be posted vouchers for the selected bank/currency and statement date"
);
assert.ok(
  treasury.includes('v.status==="posted"&&v.currency_code===reconBank?.currency_code&&v.transfer_date<=(activeRecon?.statement_date||"")'),
  "Reconciliation candidates must include only posted transfers in the statement currency and cutoff"
);
for (const rpc of [
  "create_bank_reconciliation",
  "add_bank_reconciliation_line",
  "match_bank_reconciliation_line",
  "match_bank_reconciliation_transfer_line",
  "complete_bank_reconciliation"
]) {
  assert.ok(treasury.includes(rpc), "Missing bank reconciliation RPC integration: " + rpc);
}
assert.ok(
  treasury.includes('activeReconLines.some(x=>!x.matched)'),
  "The UI must prevent completion while any statement line remains unmatched"
);
assert.ok(
  treasury.includes('activeRecon.status==="draft"'),
  "Only draft reconciliations may expose line editing and completion actions"
);
assert.ok(
  treasury.includes('!line.matched'),
  "Already matched statement lines must not expose another matching action"
);
assert.ok(
  treasury.includes("أضف سطور كشف البنك") &&
  treasury.includes("Add bank statement lines"),
  "Bank reconciliation guidance must describe the implemented workflow in Arabic and English"
);
assert.ok(
  !treasury.includes("سيتم استكمال مطابقة كشوف البنك") &&
  !treasury.includes("will be completed in the next phase"),
  "Obsolete placeholder guidance must not return"
);


const internalProduction = readFileSync("src/modules/production/InternalProductionPage.tsx", "utf8");
const subcontracting = readFileSync("src/modules/production/SubcontractingPage.tsx", "utf8");
const accounting = readFileSync("src/modules/accounting/AccountingPage.tsx", "utf8");

for (const rpc of [
  "create_bom_with_variant",
  "create_production_order_with_variant",
  "release_production_order",
  "issue_production_materials",
  "record_production_material_usage",
  "add_production_cost",
  "receive_production_output"
]) {
  assert.ok(internalProduction.includes('"'+rpc+'"'), "Missing internal production RPC integration: " + rpc);
}
for (const rpc of [
  "create_subcontract_job_with_variant",
  "dispatch_subcontract_materials",
  "record_subcontract_material_usage",
  "add_subcontract_job_cost",
  "receive_subcontract_output"
]) {
  assert.ok(subcontracting.includes('"'+rpc+'"'), "Missing subcontracting RPC integration: " + rpc);
}
for (const rpc of [
  "create_financial_period",
  "create_journal_draft",
  "close_financial_period",
  "post_journal",
  "reverse_journal"
]) {
  assert.ok(accounting.includes('"'+rpc+'"'), "Missing accounting RPC integration: " + rpc);
}
assert.ok(internalProduction.includes("accepted") && internalProduction.includes("rejected"), "Internal production UI must distinguish accepted and rejected output");
assert.ok(subcontracting.includes("accepted") && subcontracting.includes("rejected"), "Subcontracting UI must distinguish accepted and rejected output");
console.log("Operational integration contract checks passed: internal production, subcontracting and general-ledger RPC wiring.");

console.log("Operational workflow contract checks passed: bank reconciliation UI guards and RPC wiring.");
console.log("Database-level permission, concurrency, balance and rollback tests remain mandatory before production.");
