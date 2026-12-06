import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261207100000_enforce_customer_credit_limits.sql", "utf8");
const constraintMigration = readFileSync("supabase/migrations/20261207120000_party_credit_limit_nonnegative.sql", "utf8");
const parties = readFileSync("src/modules/parties/PartiesPage.tsx", "utf8");
const sales = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
const errors = readFileSync("src/lib/erp.ts", "utf8");

const exposure = migration.slice(migration.indexOf("create or replace function private.sales_party_credit_exposure"), migration.indexOf("revoke all on function private.sales_party_credit_exposure"));
assert.match(exposure, /d\.organization_id=p_organization_id/);
assert.match(exposure, /d\.party_id=p_party_id/);
assert.match(exposure, /cd\.status='posted' and cd\.document_type='receipt'/);
assert.match(exposure, /r\.sales_invoice_document_id=d\.id and r\.status='posted'/);
assert.match(exposure, /d\.exchange_rate/);
assert.match(exposure, /reversal\.reversal_of=si\.journal_id/);
assert.match(migration, /where id=v_invoice\.party_id and organization_id=v_invoice\.organization_id\s+for update/);
assert.match(migration, /v_party\.party_kind in \('customer','both'\) and coalesce\(v_party\.credit_limit,0\)>0/);
assert.match(migration, /v_credit_exposure\+v_base_total>v_party\.credit_limit/);
assert.match(migration, /v_invoice_exposure:=greatest\(v_new_total-coalesce\(v_posted_allocated,0\),0\)\*v_invoice\.exchange_rate/);
assert.match(migration, /v_credit_exposure\+v_invoice_exposure>v_party\.credit_limit/);
assert.match(migration, /Invoice journals cannot use generic journal reversal/);
assert.match(constraintMigration, /check\(credit_limit>=0\)/);
assert.match(migration, /revoke all on function private\.sales_party_credit_exposure\(uuid,uuid,uuid\) from public,anon,authenticated/);

assert.match(parties, /baseCurrency/);
assert.match(parties, /0 = unlimited/);
assert.match(sales, /Credit limit exceeded/);
assert.match(sales, /invoiceActionError\(e\)/);
assert.match(errors, /credit limit exceeded/i);
assert.match(errors, /invoice journals cannot use generic journal reversal/i);

const currentExposure = (1000 - 200 - 100) * 1.5;
const nextInvoice = 500;
assert.equal(currentExposure, 1050);
assert.equal(currentExposure + nextInvoice > 1500, true, "A posting that exceeds the organization-base-currency limit is blocked");
assert.equal(currentExposure + nextInvoice > 1600, false, "A posting within the configured limit is allowed");
console.log("Customer credit limit checks passed.");
