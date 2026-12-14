import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  "supabase/migrations/20261213161000_full_posted_sales_invoice_edit.sql",
  "utf8"
);
const invoiceUi = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
const purchaseMigration = readFileSync(
  "supabase/migrations/20261213160000_full_posted_purchase_invoice_edit.sql",
  "utf8"
);
const purchaseWrapperMigration = readFileSync(
  "supabase/migrations/20261210150000_edit_posted_purchase_invoice_full.sql",
  "utf8"
);
const purchaseUi = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const allocationLockMigration = readFileSync(
  "supabase/migrations/20261205232122_lock_invoice_during_cash_allocation.sql",
  "utf8"
);
const productionEditMigration = readFileSync(
  "supabase/migrations/20261213162000_production_plan_receipt_edit.sql",
  "utf8"
);
const partyWarehouseMigration = readFileSync(
  "supabase/migrations/20261213163000_posted_invoice_party_warehouse_edit.sql",
  "utf8"
);
const cashEditMigration = readFileSync(
  "supabase/migrations/20261213164000_posted_cash_document_transfer_edit.sql",
  "utf8"
);

for (const fragment of [
  "private.edit_posted_sales_invoice_impl",
  "public.edit_posted_sales_invoice",
  "for update",
  "private.has_permission('sales.post'",
  "private.has_permission('accounting.journal.create'",
  "private.has_permission('accounting.journal.post'",
  "financial_periods",
  "status = 'open'",
  "sales_returns",
  "cash_document_allocations",
  "sales_party_credit_exposure",
  "Credit limit exceeded",
  "line_total = round(v_new_qty * v_price - v_discount, 2)",
  "account_code = '1200'",
  "account_code = '4100'",
  "Product lines cannot be added or removed",
  "A reversed journal cannot be edited",
]) {
  assert.ok(migration.includes(fragment), "Missing posted invoice edit safeguard: " + fragment);
}

// The original posted journal must never be edited or deleted; corrections are
// recorded as a posted reversal plus a new posted adjusted journal.
for (const fragment of [
  "insert into public.journals(",
  "reversal_of",
  "perform private.post_journal_impl(v_reversal_id)",
  "private.create_journal_draft_impl(",
  "perform private.post_journal_impl(v_adjusted_id)",
  "v_reversal_date date := current_date",
  "'journal.reversed'",
  "sales_invoice.edited_with_reversal",
  "'journal_reversal_created', true",
  "set journal_id = v_adjusted_id",
]) {
  assert.ok(migration.includes(fragment), "Missing reversal safeguard: " + fragment);
}
assert.ok(
  migration.includes("generic reverse_journal RPC is intentionally"),
  "The migration must explain why it builds an invoice-specific reversal"
);
assert.ok(
  !/update\s+public\.journal_lines/i.test(migration),
  "Posted invoice edit must not edit original journal lines in place"
);
assert.ok(
  !/delete\s+from\s+public\.journals/i.test(migration),
  "Posted invoice edit must never delete the original journal"
);

for (const fragment of [
  '"edit_posted_sales_invoice"',
  "openPostedInvoiceEditor",
  "savePostedInvoiceEdit",
  "editReason",
  "editWarning",
  "t.editPosted",
]) {
  assert.ok(invoiceUi.includes(fragment), "Missing posted invoice edit UI integration: " + fragment);
}
assert.ok(
  invoiceUi.includes("قيد عكسي وقيد معدَّل جديد") &&
    invoiceUi.includes("reversal plus a new adjusted journal"),
  "The edit warning must explain that a reversal and adjusted journal are created"
);

assert.ok(
  purchaseWrapperMigration.includes("public.edit_posted_purchase_invoice"),
  "Public purchase edit wrapper must exist"
);
for (const fragment of [
  "private.edit_posted_purchase_invoice_impl",
  "financial_periods",
  "status = 'open'",
  "purchase_invoice.edited_with_reversal",
  "'journal_reversal_created', true",
  "'stock_movements_rebuilt', true",
  "linked to a goods receipt or purchase order",
  "purchase_returns",
  "perform private.post_journal_impl(v_reversal_id)",
  "perform private.post_journal_impl(v_adjusted_id)",
  "set journal_id = v_adjusted_id",
  "movement_type = 'purchase_invoice'",
  "from public.journal_lines jl",
  "purchase_invoice_allocations",
]) {
  assert.ok(purchaseMigration.includes(fragment), "Missing posted purchase invoice safeguard: " + fragment);
}
assert.ok(
  !/delete\s+from\s+public\.journals/i.test(purchaseMigration),
  "Purchase invoice full edit must never delete the original journal"
);
for (const fragment of [
  '"edit_posted_purchase_invoice"',
  "p_lines",
  "openPostedInvoiceEditor",
  "savePostedInvoiceEdit",
  "editDate",
  "editLines",
  "editLinesLocked",
  "linesLocked",
  "editDueDate",
  "editNotes",
  "editReason",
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
for (const fragment of [
  "stock_cost_layers",
  "l.source_movement_id = m.id",
  "count(l.id) = 0",
  "quantity_remaining",
  "already consumed from stock (FIFO)",
  "set layer_date = p_document_date",
]) {
  assert.ok(purchaseMigration.includes(fragment), "Missing FIFO rebuild guard safeguard: " + fragment);
}
// Full-edit extensions (20261213160000 purchase / 20261213161000 sales):
// header discount edits, purchase free-line product/unit changes and
// add/remove under the FIFO guard, sales direct-only quantity deltas via
// compensating movements (never touching the original outbound movements).
for (const fragment of [
  "p_header_discount numeric default null",
  "v_new_product_id",
  "v_remove_line",
  "Lines cannot be added to an invoice linked to a purchase order",
  "already consumed from stock (FIFO)",
]) {
  assert.ok(purchaseMigration.includes(fragment), "Missing full purchase edit safeguard: " + fragment);
}
for (const fragment of [
  "p_header_discount numeric default null",
  "private.fifo_unit_cost(v_meta.warehouse_id",
  "pg_advisory_xact_lock(hashtextextended(v_lock_key, 0))",
  "Quantities can only be changed on direct invoices without delivery allocations",
  "sales_invoice_allocations",
  "current_date::timestamptz, 'sales_invoice'",
]) {
  assert.ok(migration.includes(fragment), "Missing full sales edit safeguard: " + fragment);
}
assert.ok(
  !/delete from public\.stock_movements/i.test(migration),
  "Sales quantity edits must use compensating movements, never delete the original outbound movements"
);
// Production / subcontract / external-operation plan and receipt edits
// (20261213162000): the accepted quantity can never drop below the sold /
// consumed quantity derived from the FIFO layer, the receipt movement is
// adjusted by delta (never deleted) and compensating manufacturing
// journals keep GL and subledger equal.
for (const fragment of [
  "private.edit_production_order_plan_impl",
  "private.edit_production_receipt_impl",
  "private.edit_subcontract_job_plan_impl",
  "private.edit_subcontract_receipt_impl",
  "private.edit_external_operation_plan_impl",
  "public.edit_production_receipt",
  "public.edit_subcontract_receipt",
  "public.edit_external_operation_plan",
  "source_movement_id = m.id",
  "quantity_remaining = quantity_remaining + v_delta_accepted",
  "private.create_manufacturing_journal(",
  "errcode = 'P0001'",
  "sent_quantity",
  "production_receipt.edited",
  "subcontract_receipt.edited",
]) {
  assert.ok(productionEditMigration.includes(fragment), "Missing production receipt/plan edit safeguard: " + fragment);
}
assert.ok(
  !/delete\s+from\s+public\.stock_movements/i.test(productionEditMigration),
  "Production receipt edits must adjust the receipt movement by delta, never delete it"
);
// Posted invoice party/warehouse dimension edits (20261213163000): separate
// RPCs keep the full editors' signatures intact; party changes re-attribute
// the control journal line and are refused with settlement history.
for (const fragment of [
  "private.edit_posted_purchase_invoice_party_warehouse_impl",
  "private.edit_posted_sales_invoice_party_warehouse_impl",
  "public.edit_posted_purchase_invoice_party_warehouse",
  "public.edit_posted_sales_invoice_party_warehouse",
  "account_code = '2100'",
  "account_code = '1200'",
  "private.sales_party_credit_exposure",
  "private.fifo_unit_cost(v_new_warehouse",
  "update public.stock_cost_layers set warehouse_id = v_new_warehouse",
  "purchase_invoice.party_warehouse_edited",
  "sales_invoice.party_warehouse_edited",
]) {
  assert.ok(partyWarehouseMigration.includes(fragment), "Missing posted invoice party/warehouse edit safeguard: " + fragment);
}
// Posted cash voucher / transfer edits (20261213164000): reversal plus
// adjusted journal, allocations revalidated, transfer source balance
// re-guarded after the reversal.
for (const fragment of [
  "private.edit_posted_cash_document_impl",
  "private.edit_posted_cash_transfer_impl",
  "public.edit_posted_cash_document",
  "public.edit_posted_cash_transfer",
  "private.validate_cash_document_allocations_with_gl_impl(v_doc.id)",
  "treasury-source:",
  "treasury.voucher.edited",
  "treasury.transfer.edited",
  "perform private.post_journal_impl(v_reversal_id)",
  "perform private.post_journal_impl(v_adjusted_id)",
]) {
  assert.ok(cashEditMigration.includes(fragment), "Missing posted cash edit safeguard: " + fragment);
}
assert.ok(
  !/delete\s+from\s+public\.journals/i.test(cashEditMigration),
  "Posted cash edits must reverse journals, never delete them"
);
console.log("Posted sales invoice reversal edit and full posted purchase invoice edit contracts passed.");
console.log("Database execution and transaction rollback tests are still required before production.");
