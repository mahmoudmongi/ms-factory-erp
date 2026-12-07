import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration=readFileSync("supabase/migrations/20261208040000_general_document_attachments.sql","utf8");
const accessMigration=readFileSync("supabase/migrations/20261208040100_document_attachment_access_rpc.sql","utf8");
const indexMigration=readFileSync("supabase/migrations/20261208040200_document_attachment_fk_indexes.sql","utf8");
const rlsMigration=readFileSync("supabase/migrations/20261208040300_document_attachment_rls_initplan.sql","utf8");
const gate=readFileSync("supabase/tests/document_attachments_gate.sql","utf8");
const component=readFileSync("src/components/DocumentAttachments.tsx","utf8");
const css=readFileSync("src/styles.css","utf8");
const pages=[
 "src/modules/trading/SalesInvoicePage.tsx",
 "src/modules/trading/PurchaseInvoicePage.tsx",
 "src/modules/treasury/TreasuryPage.tsx",
 "src/modules/production/InternalProductionPage.tsx",
 "src/modules/production/SubcontractingPage.tsx",
 "src/modules/production/QualityPage.tsx",
 "src/modules/hr/HRPage.tsx",
 "src/modules/accounting/BudgetsPage.tsx",
 "src/modules/accounting/AccountingPage.tsx",
 "src/modules/trading/ReturnsPage.tsx",
 "src/modules/trading/SalesDeliveryPage.tsx",
 "src/modules/trading/PurchaseReceivingPage.tsx",
].map(path=>({path,content:readFileSync(path,"utf8")}));

assert.match(migration,/insert into storage\.buckets[\s\S]*'ms-factory-attachments'[\s\S]*false[\s\S]*20971520/);
assert.match(migration,/create table if not exists public\.document_attachments/);
assert.match(migration,/enable row level security/);
assert.match(migration,/status in\('pending','uploaded','deleted'\)/);
assert.match(migration,/private\.resolve_document_attachment_scope/);
assert.match(migration,/private\.can_view_document_attachment/);
assert.match(migration,/private\.can_manage_document_attachment/);
assert.match(migration,/create policy ms_factory_attachments_select/);
assert.match(migration,/create policy ms_factory_attachments_insert/);
assert.match(migration,/create policy ms_factory_attachments_delete/);
assert.match(migration,/private\.create_document_attachment_impl/);
assert.match(migration,/private\.finalize_document_attachment_impl/);
assert.match(migration,/private\.delete_document_attachment_impl/);
assert.match(migration,/revoke all on public\.document_attachments from public,anon,authenticated/);
assert.match(migration,/grant select on public\.document_attachments to authenticated/);
assert.match(accessMigration,/public\.get_document_attachment_access/);
assert.match(indexMigration,/document_attachments_organization_idx/);
assert.match(indexMigration,/document_attachments_deleted_by_idx/);
assert.match(rlsMigration,/select auth\.uid\(\)/);
assert.match(gate,/Read-only sales role/);
assert.match(gate,/supported_entities/);
assert.match(gate,/Unsupported attachment MIME type was accepted/);
assert.match(gate,/Oversized attachment was accepted/);
assert.match(gate,/unexpectedly uploaded a file/);
assert.match(gate,/Soft-deleted attachment remained readable/);
assert.match(component,/get_document_attachment_access/);
assert.match(component,/create_document_attachment/);
assert.match(component,/finalize_document_attachment/);
assert.match(component,/delete_document_attachment/);
assert.match(component,/storage\.from\(meta\.bucket_id\)\.upload/);
assert.match(component,/storage\.from\(file\.storage_bucket\)\.download/);
assert.match(component,/storage\.from\(file\.storage_bucket\)\.remove/);
assert.match(component,/MAX_FILE_SIZE=20\*1024\*1024/);
assert.match(component,/language==="ar"/);
assert.match(css,/\.attachment-modal/);
assert.match(css,/\.attachment-row/);
for(const page of pages){
 assert.match(page.content,/DocumentAttachments/,"Page " + page.path + " must expose the shared attachment panel");
}
console.log("Document attachment checks passed: private storage, scoped permissions, lifecycle, bilingual UI and module integration.");
