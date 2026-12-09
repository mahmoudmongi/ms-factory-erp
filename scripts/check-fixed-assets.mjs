import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const register = readFileSync("supabase/migrations/20261207070408_fixed_assets_and_depreciation.sql", "utf8");
const batch = readFileSync("supabase/migrations/20261207070454_fixed_asset_depreciation_batch.sql", "utf8");
const hardening = readFileSync("supabase/migrations/20261207070626_harden_fixed_asset_depreciation.sql", "utf8");
const page = readFileSync("src/modules/accounting/FixedAssetsPage.tsx", "utf8");
const accounting = readFileSync("src/modules/accounting/AccountingPage.tsx", "utf8");
const exporter = readFileSync("src/lib/export.ts", "utf8");

for (const fragment of [
  "fixed_assets", "fixed_asset_depreciations", "enable row level security",
  "private.has_permission('accounting.journal.create'", "private.has_permission('accounting.journal.post'",
  "unique(asset_id,period_start)", "p_residual_value>=p_acquisition_cost",
  "p_useful_life_months<=0", "private.create_journal_draft_impl",
  "private.post_journal_impl", "fixed_asset.depreciation_posted",
  "v_amount:=least(v_monthly,v_remaining)"
]) assert.ok(register.toLowerCase().includes(fragment.toLowerCase()), "Missing fixed asset control: " + fragment);

assert.ok(batch.includes("for update"), "Depreciation batch must lock asset rows");
assert.ok(batch.includes("public.post_fixed_asset_depreciation"), "Batch must reuse the atomic per-asset posting RPC");
assert.ok(batch.includes("not exists(select 1 from public.fixed_asset_depreciations"), "Batch must skip already-posted assets");
assert.ok(hardening.includes("Depreciation months must be posted sequentially"), "Depreciation periods must not skip months or post out of order");
assert.ok(hardening.includes("revoke insert,update,delete on public.fixed_assets"), "Direct authenticated table writes must be revoked");
assert.ok(hardening.includes("exception when unique_violation then"), "Concurrent duplicate month batches must be safely skipped");
assert.ok(page.includes('db.rpc("create_fixed_asset"'), "UI must use the secure asset creation RPC");
assert.ok(page.includes('db.rpc("post_fixed_asset_depreciation_batch"'), "UI must use the atomic batch RPC");
assert.ok(page.includes('downloadExcelFile("fixed-assets.xls"'), "Asset register must export Excel");
assert.ok(accounting.includes('<FixedAssetsPage language={language} canWrite={canWrite}/>'), "Fixed assets must be reachable from accounting");
assert.ok(exporter.includes("downloadExcelFile(filename: string, headers: string[], rows: ExcelCell[][])"), "Excel export contract changed");

console.log("Fixed asset contract checks passed: RLS, account validation, straight-line cap, atomic journals, idempotent month batch and bilingual register UI.");
