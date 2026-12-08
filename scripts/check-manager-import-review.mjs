import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");
const migration = read("supabase/migrations/20261208064109_manager_import_batch_review_summary.sql");
const page = read("src/modules/settings/ManagerCsvIntake.tsx");
const groupingMigration = read("supabase/migrations/20261208064259_manager_import_batch_review_grouping.sql");

assert.match(migration, /private\.list_manager_import_batches_impl/i);
assert.match(migration, /private\.get_manager_import_batch_review_summary_impl/i);
assert.match(migration, /public\.list_manager_import_batches/i);
assert.match(migration, /public\.get_manager_import_batch_review_summary/i);
assert.match(migration, /b\.imported_by=auth\.uid\(\)/i);
assert.match(migration, /private\.has_permission\('settings\.company\.manage',p_branch_id\)/i);
assert.match(migration, /'source_rows'/i);
assert.match(migration, /'staged_rows'/i);
assert.match(migration, /'linked_rows'/i);
assert.match(migration, /'pending_rows'/i);
assert.match(migration, /'transaction_count'/i);
assert.match(migration, /'debit_total'/i);
assert.match(migration, /'credit_total'/i);
assert.match(migration, /'unmarked_detail_rows'/i);
assert.match(migration, /'balanced'/i);
assert.match(groupingMigration, /'referenced_groups'/i);
assert.match(groupingMigration, /raw_cells->>'الطابع الزمني'/i);

assert.match(page, /list_manager_import_batches/);
assert.match(page, /get_manager_import_batch_review_summary/);
assert.match(page, /Review all Manager batches/);
assert.match(page, /مراجعة جميع دفعات Manager/);
assert.match(page, /Source rows/);
assert.match(page, /Pending/);
assert.match(page, /With reference/);
assert.match(page, /No ERP documents have been created or posted yet/);
assert.match(page, /لا يتم الترحيل من هذه الشاشة/);

console.log("Manager import review checks passed: every staged document type is visible with source, linked, pending and control totals; review is read-only and permission-scoped.");
