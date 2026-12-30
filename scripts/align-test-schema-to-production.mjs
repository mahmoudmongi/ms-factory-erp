#!/usr/bin/env node
// Align Production's stored functions and views with Test (Test is the reference build).
//
//   node scripts/align-test-schema-to-production.mjs            # report only
//   node scripts/align-test-schema-to-production.mjs --execute  # apply CREATE OR REPLACE
//
// Only definitions that actually differ are touched; tables, columns, policies and triggers
// are already identical between the two projects.
import { createRequire } from "node:module";

const TEST_REF = "kgnucuzqiauufyiageez";
const PRODUCTION_REF = "zscquwqjcjdzswbwzvsc";

const refOf = (value) => {
  try {
    const parsed = new URL(value);
    return (parsed.username.split(".")[1] || parsed.hostname.split(".")[1] || "").trim();
  } catch {
    return "";
  }
};
if (refOf(process.env.TEST_DATABASE_URL || "") !== TEST_REF) {
  console.error("REFUSED: TEST_DATABASE_URL is not the Test project");
  process.exit(1);
}
if (refOf(process.env.PRODUCTION_DATABASE_URL || "") !== PRODUCTION_REF) {
  console.error("REFUSED: PRODUCTION_DATABASE_URL is not the Production project");
  process.exit(1);
}

const execute = process.argv.includes("--execute");
const require = createRequire(import.meta.url);
const pg = require("pg");

const source = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL, ssl: { rejectUnauthorized: false } });
const target = new pg.Client({ connectionString: process.env.PRODUCTION_DATABASE_URL, ssl: { rejectUnauthorized: false } });
await source.connect();
await target.connect();

const functions = async (client) =>
  (await client.query(`select n.nspname schema_name, p.proname, pg_get_function_identity_arguments(p.oid) args,
      md5(p.prosrc) body_hash, pg_get_functiondef(p.oid) ddl
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','private')`)).rows;

const views = async (client) =>
  (await client.query(`select c.relname view_name, pg_get_viewdef(c.oid, true) def,
      coalesce(array_to_string(c.reloptions, ','), '') options, md5(pg_get_viewdef(c.oid, true)) def_hash
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v'`)).rows;

const sourceFunctions = await functions(source);
const targetFunctions = await functions(target);
const key = (f) => `${f.schema_name}.${f.proname}(${f.args})`;
const targetByKey = new Map(targetFunctions.map((f) => [key(f), f]));
const functionChanges = sourceFunctions.filter((f) => targetByKey.get(key(f))?.body_hash !== f.body_hash);

const sourceViews = await views(source);
const targetViews = await views(target);
const targetViewByKey = new Map(targetViews.map((v) => [v.view_name, v]));
const viewChanges = sourceViews.filter((v) => targetViewByKey.get(v.view_name)?.def_hash !== v.def_hash);

console.log(`functions to align: ${functionChanges.length}`);
for (const f of functionChanges) console.log(`  ${key(f)}`);
console.log(`views to align: ${viewChanges.length}`);
for (const v of viewChanges) console.log(`  ${v.view_name}${v.options ? ` [${v.options}]` : ""}`);

if (!execute) {
  console.log("\nReport only — nothing applied.");
  await source.end();
  await target.end();
  process.exit(0);
}

await target.query("begin");
try {
  for (const f of functionChanges) await target.query(f.ddl);
  for (const v of viewChanges) {
    const options = v.options ? ` with (${v.options})` : "";
    await target.query(`create or replace view public.${v.view_name}${options} as ${v.def}`);
  }
  await target.query("commit");
  console.log("\nApplied and committed.");
} catch (error) {
  await target.query("rollback");
  console.error(`\nAborted and rolled back: ${error.message}`);
  process.exitCode = 1;
} finally {
  await source.end();
  await target.end();
}
