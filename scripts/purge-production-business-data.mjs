#!/usr/bin/env node
// Production purge: delete all business rows, keep company setup and reference data.
//
//   node scripts/purge-production-business-data.mjs                 # dry run (always rolls back)
//   node scripts/purge-production-business-data.mjs --execute --backup-verified
//
// Extra flags: --keep-catalog (keep products / variants / BOMs / parties)
//
// Requirements for --execute:
//   * CONFIRM=PURGE_PRODUCTION_BUSINESS_DATA in the environment
//   * --backup-verified: a fresh, verified Production backup already exists
//     (.github/workflows/backup.yml stores it in Backblaze B2; see docs/BACKUP_RUNBOOK.md)
// The connection string must be the Production project, never Test.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const PRODUCTION_REF = "zscquwqjcjdzswbwzvsc";
const CONFIRM_TOKEN = "PURGE_PRODUCTION_BUSINESS_DATA";
const SQL_FILE = path.resolve("supabase/cleanup/production_purge_business_data.sql");

const argv = process.argv.slice(2);
const execute = argv.includes("--execute");
const backupVerified = argv.includes("--backup-verified");
const keepCatalog = argv.includes("--keep-catalog");

function fail(message) {
  console.error(`REFUSED: ${message}`);
  process.exit(1);
}

const url = process.env.PRODUCTION_DATABASE_URL || process.env.DB_URL || "";
if (!url) fail("PRODUCTION_DATABASE_URL is not set");
const projectRef = (() => {
  try {
    const parsed = new URL(url);
    return (parsed.username.split(".")[1] || parsed.hostname.split(".")[1] || "").trim();
  } catch {
    return "";
  }
})();
if (projectRef !== PRODUCTION_REF) fail(`connection string is not the Production project (${projectRef || "unknown"})`);
if (execute && process.env.CONFIRM !== CONFIRM_TOKEN) fail(`set CONFIRM=${CONFIRM_TOKEN} to execute`);
if (execute && !backupVerified) fail("pass --backup-verified only after a fresh Production backup has been verified");

let pg;
try {
  pg = createRequire(import.meta.url)("pg");
} catch {
  fail("pg is not installed — run: npm install --no-save pg");
}

const BUSINESS_TABLES = [
  "documents", "document_lines", "journals", "journal_lines", "cash_documents", "cash_transfers",
  "stock_movements", "stock_cost_layers", "stock_counts", "stock_transfers",
  "sales_invoices", "sales_returns", "sales_deliveries", "purchase_invoices", "purchase_returns", "purchase_receipts",
  "production_orders", "subcontract_jobs", "quality_inspections", "fixed_assets", "financial_budgets",
  "hr_employees", "audit_log", "error_logs",
];
const KEEP_TABLES = [
  "organizations", "branches", "profiles", "roles", "permissions", "user_roles", "user_module_access",
  "currencies", "units_of_measure", "product_types", "warehouses", "quality_defect_codes",
  "chart_of_accounts", "cash_boxes", "bank_accounts", "wallet_accounts", "financial_periods",
];

const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();
await client.query("set statement_timeout = '180s'");

async function counts(tables) {
  const out = {};
  for (const table of tables) {
    const { rows } = await client.query(`select count(*)::bigint as n from public.${table}`);
    out[table] = Number(rows[0].n);
  }
  return out;
}

const before = await counts([...BUSINESS_TABLES, ...KEEP_TABLES]);
console.log(`Mode: ${execute ? "EXECUTE" : "DRY RUN (always rolled back)"} · catalog: ${keepCatalog ? "kept" : "purged"}`);
console.log(`Project: ${projectRef}`);
console.log("\nBefore:");
for (const table of BUSINESS_TABLES) if (before[table]) console.log(`  ${String(before[table]).padStart(7)}  ${table}`);

await client.query("begin");
try {
  await client.query("select set_config('app.purge_confirm', $1::text, true)", [CONFIRM_TOKEN]);
  await client.query("select set_config('app.purge_catalog', $1::text, true)", [keepCatalog ? "false" : "true"]);
  // Bypasses the posted-journal immutability trigger for this transaction only.
  await client.query("set local session_replication_role = replica");
  await client.query(fs.readFileSync(SQL_FILE, "utf8"));
  await client.query(
    `insert into public.audit_log (action, entity_type, after_data)
     values ('production_purge', 'database', jsonb_build_object(
       'mode', $1::text, 'catalog_purged', $2::boolean, 'removed_rows', $3::jsonb, 'at', now()))`,
    [execute ? "execute" : "dry_run", !keepCatalog, JSON.stringify(Object.fromEntries(BUSINESS_TABLES.map((t) => [t, before[t]])))],
  );

  const after = await counts([...BUSINESS_TABLES, ...KEEP_TABLES]);
  console.log("\nAfter (inside the transaction):");
  for (const table of BUSINESS_TABLES) console.log(`  ${String(after[table]).padStart(7)}  ${table}`);
  console.log("\nReference data (must be unchanged):");
  for (const table of KEEP_TABLES) {
    const flag = after[table] === before[table] ? "ok" : "CHANGED";
    console.log(`  ${String(after[table]).padStart(5)}  ${table.padEnd(22)} ${flag}`);
  }
  const drift = KEEP_TABLES.filter((t) => after[t] !== before[t]);
  if (drift.length) throw new Error(`reference tables changed: ${drift.join(", ")}`);

  if (execute) {
    await client.query("commit");
    console.log("\nCommitted. Production now holds reference data only.");
  } else {
    await client.query("rollback");
    console.log("\nDry run rolled back — nothing changed.");
  }
} catch (error) {
  await client.query("rollback");
  console.error(`\nAborted and rolled back: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
