import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  "supabase/migrations/20261205230000_edit_posted_sales_invoice_in_place.sql",
  "utf8"
);
const invoiceUi = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
const purchaseMigration = readFileSync(
  "supabase/migrations/20261205230100_edit_posted_purchase_invoice_details.sql",
  "utf8"
);
const purchaseUi = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const allocationLockMigration = readFileSync(
  "supabase/migrations/20261205230200_lock_invoice_during_cash_allocation.sql",
  "utf8"
);

for (const fragment of [
  "private.edit_posted_sales_invoice_impl",
  "public.edit_posted_sales_invoice",
  "for update",
  "private.has_permission('sales.post'",
  "private.has_permission('accounting.journal.post'",
  "financial_periods",
  "status = 'open'",
  "sales_returns",
  "cash_document_allocations",
  "line_total = round(v_qty * v_price - v_discount, 2)",
  "account_code = '1200'",
  "account_code = '4100'",
  "sales_invoice.edited_in_place",
  "'journal_reversal_created', false"
]) {
  assert.ok(migration.includes(fragment), "Missing posted invoice edit safeguard: " + fragment);
}
assert.ok(
  !/insert\s+into\s+public\.journals/i.test(migration),
  "Posted invoice edit must not create a replacement or reversal journal"
);
assert.ok(
  migration.includes("Product lines cannot be added or removed") &&
  migration.includes("A reversed journal cannot be edited"),
  "Posted invoice edit must preserve the original document and journal identity"
);
for (const fragment of [
  '"edit_posted_sales_invoice"',
  "openPostedInvoiceEditor",
  "savePostedInvoiceEdit",
  "editReason",
  "editWarning",
  "t.editPosted"
]) {
  assert.ok(invoiceUi.includes(fragment), "Missing posted invoice edit UI integration: " + fragment);
}
for (const fragment of [
  "private.edit_posted_purchase_invoice_details_impl",
  "public.edit_posted_purchase_invoice_details",
  "financial_periods",
  "status = 'open'",
  "purchase_invoice.details_edited_in_place",
  "'journal_reversal_created', false"
]) {
  assert.ok(purchaseMigration.includes(fragment), "Missing posted purchase invoice safeguard: " + fragment);
}
assert.ok(
  !/insert\s+into\s+public\.journals/i.test(purchaseMigration),
  "Purchase invoice metadata edit must not create a journal"
);
for (const fragment of [
  '"edit_posted_purchase_invoice_details"',
  "openPostedInvoiceEditor",
  "savePostedInvoiceEdit",
  "editDueDate",
  "editNotes",
  "editReason"
]) {
  assert.ok(purchaseUi.includes(fragment), "Missing purchase invoice edit UI integration: " + fragment);
}
assert.ok(
  allocationLockMigration.includes("for update;"),
  "Cash allocations must lock the invoice row to serialize with posted invoice edits"
);
assert.ok(
  allocationLockMigration.includes("create_cash_document_draft_impl") &&
    allocationLockMigration.includes("cd.status <> 'cancelled'") &&
    allocationLockMigration.includes("Duplicate invoice allocations are not allowed"),
  "The invoice allocation lock must serialize edits, reserve drafts and reject duplicate invoice rows"
);
console.log("Posted sales invoice edit contract checks passed.");
console.log("Database execution and transaction rollback tests are still required before production.");
