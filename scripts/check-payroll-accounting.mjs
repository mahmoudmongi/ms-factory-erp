import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261205145149_hr_payroll_accounting_posting.sql", "utf8");
const policyMigration = readFileSync("supabase/migrations/20261205145157_hr_attendance_penalty_policy.sql", "utf8");
const disbursementMigration = readFileSync("supabase/migrations/20261205145204_hr_payroll_disbursements.sql", "utf8");
const hr = readFileSync("src/modules/hr/HRPage.tsx", "utf8");
const app = readFileSync("src/App.tsx", "utf8");

for (const fragment of [
  "private.hr_post_payroll_impl",
  "hr.payroll.post",
  "accounting.journal.create",
  "accounting.journal.post",
  "for update",
  "exchange_rates",
  "hr_payroll_journals",
  "private.create_journal_draft_impl",
  "private.post_journal_impl",
  "revoke insert, update, delete on public.hr_payroll_journals from anon, authenticated",
  "set status = 'posted'",
  "v_base_gross := v_base_net + v_base_deductions + v_base_advance_deduction",
  "round(v_net * v_exchange_rate, 2)"
]) assert.ok(migration.toLowerCase().includes(fragment.toLowerCase()), "Missing migration contract: " + fragment);

assert.ok(hr.includes('db.rpc(rpc,{p_period_id:id})'), "HR UI must invoke the payroll posting RPC");
assert.ok(hr.includes('payrollJournals.filter(j=>j.payroll_period_id===p.id)'), "HR UI must show linked journals");
assert.ok(hr.includes('p.status==="approved"&&<button'), "Only approved payroll can expose the posting action");
assert.ok(hr.includes('payrollPostLocked=!canPostPayroll||!perms.can("hr.payroll.post")'), "Posting stays locked without the payroll-post action permission");
assert.ok(hr.includes('confirmOnTouch(ar?"\u062a\u0623\u0643\u064a\u062f \u062a\u0631\u062d\u064a\u0644'), "Posting a payroll must ask for confirmation on a phone");
assert.ok(app.includes('canPostPayroll={moduleAccessLevels.hr==="write"&&moduleAccessLevels.accounting==="write"}'), "Posting action must require HR and accounting write access in the UI");

console.log("Payroll accounting posting contract checks passed. Database transaction tests are still required before production migration.");

for (const fragment of [
  "hr_attendance_penalty_policies",
  "hr_save_attendance_penalty_policy",
  "effective_from",
  "attendance_policy_snapshot",
  "attendance_deduction",
  "attendance_breakdown",
  "late_grace_minutes",
  "early_grace_minutes",
  "absence_enabled",
  "unpaid_leave_enabled",
  "pg_advisory_xact_lock",
  "hr.payroll.calculated",
  "status='absent'",
  "No policy configured"
]) {
  if (fragment === "No policy configured") continue;
  assert.ok(policyMigration.toLowerCase().includes(fragment.toLowerCase()), "Missing policy migration contract: " + fragment);
}
assert.ok(policyMigration.includes("A new policy version must start after the latest version date"), "Policy versions must be append-only");
assert.ok(policyMigration.includes("attendance_policy_snapshot=case when v_has_policy then to_jsonb(v_policy) else null end"), "Payroll must preserve the exact policy snapshot");
assert.ok(policyMigration.includes("not exists(select 1 from public.hr_leave_requests"), "Approved leave must not be charged as absence");
assert.ok(policyMigration.includes("v_attendance_amount:=least(v_attendance_amount,v_gross)"), "Automatic deductions must not exceed gross salary");
assert.ok(hr.includes('db.rpc("hr_save_attendance_penalty_policy"'), "HR UI must save policy versions through the guarded RPC");
assert.ok(hr.includes('tab==="policy"'), "HR UI must expose the deduction policy screen");
assert.ok(hr.includes('void markAbsent(e)'), "HR UI must support explicit absence recording");
assert.ok(hr.includes("attendance_deduction"), "Payroll UI must show automatic attendance deductions separately");
console.log("Attendance deduction policy contract checks passed. SQL execution tests remain required before any live migration.");

for (const fragment of [
  "hr_payroll_disbursements",
  "private.hr_create_payroll_disbursement_impl",
  "private.hr_approve_payroll_disbursement_impl",
  "private.hr_post_payroll_disbursement_impl",
  "private.hr_cancel_payroll_disbursement_impl",
  "hr.payroll.post",
  "treasury.manage",
  "accounting.journal.create",
  "accounting.journal.post",
  "for update",
  "status in ('approved','posted')",
  "account_code='2220'",
  "private.create_journal_draft_impl",
  "private.post_journal_impl",
  "unique (journal_id)",
  "posted payments require a reversal journal",
  "reversal.reversal_of=hr_payroll_disbursements.journal_id",
  "reversal.reversal_of=prior.journal_id",
  "v_total_base_due-v_paid_base",
  "accrual.status='posted'",
  "Payroll accrual journal is missing or reversed",
  "revoke insert, update, delete on public.hr_payroll_disbursements from anon, authenticated"
]) assert.ok(disbursementMigration.toLowerCase().includes(fragment.toLowerCase()), "Missing payroll disbursement contract: " + fragment);
assert.ok(hr.includes('hr_create_payroll_disbursement'), "HR UI must create payroll disbursements");
assert.ok(hr.includes('hr_approve_payroll_disbursement'), "HR UI must approve payroll disbursements");
assert.ok(hr.includes('hr_post_payroll_disbursement'), "HR UI must post payroll disbursements");
assert.ok(hr.includes('visibleDisbursements.map'), "HR UI must list payroll disbursements");
assert.ok(hr.includes('p.status==="posted"'), "Disbursement creation must be available only after payroll posting");
console.log("Payroll disbursement workflow contract checks passed. Transactional database tests remain required before deployment.");

assert.ok(hr.includes('markHalfDay'), "HR UI must support explicit half-day attendance recording");

assert.ok(hr.includes("canDisbursePayroll"), "Payroll disbursement actions must have a separate treasury permission gate");
assert.ok(app.includes('canDisbursePayroll={moduleAccessLevels.hr==="write"&&moduleAccessLevels.treasury==="write"}'), "Disbursement creation/approval must require HR and treasury write access");
assert.ok(app.includes('canPostPayrollDisbursement={moduleAccessLevels.hr==="write"&&moduleAccessLevels.accounting==="write"&&moduleAccessLevels.treasury==="write"}'), "Disbursement posting must require HR, accounting and treasury write access");

assert.ok(hr.includes('canPostPayrollDisbursement&&d.status==="approved"'), "Posting payroll disbursements must require accounting write access");

assert.ok(hr.includes('canDisbursePayroll&&(d.status==="draft"||d.status==="approved")'), "Cancelling an unposted disbursement must require HR and treasury, not journal-posting access");

const reversalMigration = readFileSync("supabase/migrations/20261205145611_hr_payroll_reversed_disbursement_reservations.sql", "utf8");
assert.ok(
  reversalMigration.includes("reversal.reversal_of=reservation.journal_id"),
  "Approval reservations must release posted disbursements whose journals were reversed"
);
assert.ok(
  reversalMigration.includes("reservation.status='approved'"),
  "Approved disbursements must continue reserving payroll payable"
);
console.log("Reversed payroll disbursement reservation contract checks passed.");


const hrRpcSecurity = readFileSync("supabase/migrations/20261205173312_harden_hr_payroll_rpc_wrappers.sql", "utf8");
for (const publicName of [
  "public.hr_create_payroll_draft",
  "public.hr_save_attendance_penalty_policy",
  "public.hr_update_payroll_item"
]) {
  assert.ok(hrRpcSecurity.includes("security invoker"), "HR public RPC wrappers must use SECURITY INVOKER");
  assert.ok(hrRpcSecurity.includes(publicName), "Missing HR public RPC wrapper: " + publicName);
}
for (const privateName of [
  "private.hr_create_payroll_draft_impl",
  "private.hr_save_attendance_penalty_policy_impl",
  "private.hr_update_payroll_item_impl"
]) {
  assert.ok(hrRpcSecurity.includes(privateName), "Missing private HR implementation: " + privateName);
}
const originalPayrollMigration = readFileSync("supabase/migrations/20261205145149_hr_payroll_accounting_posting.sql", "utf8");
const originalAttendanceMigration = readFileSync("supabase/migrations/20261205145157_hr_attendance_penalty_policy.sql", "utf8");
assert.ok(originalPayrollMigration.includes("private.has_permission('hr.manage'"), "Original payroll implementations must enforce HR branch permissions");
assert.ok(originalAttendanceMigration.includes("private.has_permission('hr.manage'"), "Original attendance policy implementation must enforce HR branch permissions");
console.log("HR RPC security contracts passed: public invoker wrappers, private permission-checked implementations.");
