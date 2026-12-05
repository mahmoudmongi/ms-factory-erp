import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261205120000_hr_payroll_accounting_posting.sql", "utf8");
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
  "set status = 'posted'"
]) assert.ok(migration.toLowerCase().includes(fragment.toLowerCase()), "Missing migration contract: " + fragment);

assert.ok(hr.includes('db.rpc(rpc,{p_period_id:id})'), "HR UI must invoke the payroll posting RPC");
assert.ok(hr.includes('payrollJournals.filter(j=>j.payroll_period_id===p.id)'), "HR UI must show linked journals");
assert.ok(hr.includes('canPostPayroll&&p.status==="approved"'), "Only approved payroll can expose the posting action");
assert.ok(app.includes('canPostPayroll={moduleAccessLevels.hr==="write"&&moduleAccessLevels.accounting==="write"}'), "Posting action must require HR and accounting write access in the UI");

console.log("Payroll accounting posting contract checks passed. Database transaction tests are still required before production migration.");
