import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const directory = join(process.cwd(), "supabase", "migrations");
const files = readdirSync(directory).filter((file) => file.endsWith(".sql")).sort();
const versions = new Set();
const names = new Set();
const errors = [];

for (const file of files) {
  const match = /^(\d{14})_([a-z0-9_]+)\.sql$/.exec(file);
  if (!match) {
    errors.push(`Invalid migration filename: ${file}`);
    continue;
  }
  const [, version, name] = match;
  if (versions.has(version)) errors.push(`Duplicate migration version: ${version}`);
  if (names.has(name)) errors.push(`Duplicate migration name: ${name}`);
  versions.add(version);
  names.add(name);
}

const readMigration = (name) => readFileSync(join(directory, name), "utf8");
const fixedAssetSecurity = readMigration("20261208043000_fixed_asset_security_invoker_wrappers.sql");
const policyConsolidation = readMigration("20261208041000_consolidate_quality_read_policies.sql");
const managerBatch = readMigration("20261208032000_prepare_manager_purchase_invoice_batch.sql");

for (const functionName of ["create_fixed_asset", "post_fixed_asset_depreciation", "post_fixed_asset_depreciation_batch"]) {
  const lowerSecuritySql = fixedAssetSecurity.toLowerCase();
  const wrapperStart = lowerSecuritySql.indexOf(`create or replace function public.${functionName}`);
  assert.notEqual(wrapperStart, -1, `Missing public wrapper for ${functionName}`);
  const wrapperEnd = lowerSecuritySql.indexOf("$wrapper$", wrapperStart) + 10;
  assert.ok(wrapperEnd >= 10, `Missing SQL wrapper body for ${functionName}`);
  const wrapper = lowerSecuritySql.slice(wrapperStart, wrapperEnd);
  assert.match(wrapper, /security invoker/i, `${functionName} must remain SECURITY INVOKER`);
}
for (const functionName of ["create_fixed_asset_impl", "post_fixed_asset_depreciation_impl", "post_fixed_asset_depreciation_batch_impl"]) {
  assert.match(fixedAssetSecurity, new RegExp(`create or replace function private\\.${functionName}`, "i"));
}
assert.match(fixedAssetSecurity, /private\.post_fixed_asset_depreciation_impl\(v_asset\.id,p_period_start\)/);
assert.equal((policyConsolidation.match(/create policy /gi) || []).length, 7, "Expected one consolidated read policy for each reviewed table.");
assert.match(managerBatch, /prepare_manager_purchase_invoice_batch/);
assert.match(managerBatch, /accepted_quantity\s*=\s*[^,;]+/i);

if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Validated ${files.length} migration files: unique timestamps/names plus fixed-asset RPC security, policy consolidation and Manager batch contracts.`);
}
