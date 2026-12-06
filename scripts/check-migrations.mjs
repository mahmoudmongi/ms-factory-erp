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

const privateImportSecurityFile = "20261206173813_secure_private_manager_import_tables_rls.sql";
if (!files.includes(privateImportSecurityFile)) {
  errors.push(`Missing security migration: ${privateImportSecurityFile}`);
} else {
  const sql = readFileSync(join(directory, privateImportSecurityFile), "utf8").toLowerCase();
  for (const table of [
    "private.manager_import_batches",
    "private.manager_import_control_totals",
    "private.manager_import_source_rows"
  ]) {
    const statement = new RegExp(
      `alter\\s+table\\s+${table.replaceAll(".", "\\.")}\\s+enable\\s+row\\s+level\\s+security`,
      "i"
    );
    if (!statement.test(sql)) errors.push(`Private import table is missing RLS enablement: ${table}`);
  }
}

if (errors.length) {
  console.error(errors.join("\\n"));
  process.exitCode = 1;
} else {
  console.log(`Validated ${files.length} migration files and private import-table RLS hardening.`);
}
