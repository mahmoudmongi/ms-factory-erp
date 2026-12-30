#!/usr/bin/env node
// Make Production an exact copy of Test's application data.
//
//   node scripts/clone-test-to-production.mjs                      # dry run: report only
//   CONFIRM=CLONE_TEST_TO_PRODUCTION node scripts/clone-test-to-production.mjs --execute --backup-verified
//
// What it does, inside one Production transaction:
//   1. copies Test's auth users/identities that are missing in Production (keeps existing ones)
//   2. truncates every public table and copies every row from Test with COPY ... CSV
//   3. re-creates a super-admin profile for the pre-existing Production login
//   4. verifies per-table row counts and the accounting/stock totals against Test
//   5. writes one audit_log row (action = production_clone_from_test)
//
// Requirements: pg + pg-copy-streams (`npm install --no-save pg pg-copy-streams`), a verified
// Production backup, and both connection strings in the environment.
import { createRequire } from "node:module";

const TEST_REF = "kgnucuzqiauufyiageez";
const PRODUCTION_REF = "zscquwqjcjdzswbwzvsc";
const CONFIRM_TOKEN = "CLONE_TEST_TO_PRODUCTION";
const LEGACY_USERNAME = "mahmoud.mongy.prod";

const argv = process.argv.slice(2);
const execute = argv.includes("--execute");
const backupVerified = argv.includes("--backup-verified");

const refOf = (value) => {
  try {
    const parsed = new URL(value);
    return (parsed.username.split(".")[1] || parsed.hostname.split(".")[1] || "").trim();
  } catch {
    return "";
  }
};
const fail = (message) => {
  console.error(`REFUSED: ${message}`);
  process.exit(1);
};

const sourceUrl = process.env.TEST_DATABASE_URL || "";
const targetUrl = process.env.PRODUCTION_DATABASE_URL || "";
if (refOf(sourceUrl) !== TEST_REF) fail("TEST_DATABASE_URL is not the Test project");
if (refOf(targetUrl) !== PRODUCTION_REF) fail("PRODUCTION_DATABASE_URL is not the Production project");
if (execute && process.env.CONFIRM !== CONFIRM_TOKEN) fail(`set CONFIRM=${CONFIRM_TOKEN} to execute`);
if (execute && !backupVerified) fail("pass --backup-verified after a verified Production backup");

const require = createRequire(import.meta.url);
const pg = require("pg");
const { from: copyFrom, to: copyTo } = require("pg-copy-streams");
const { pipeline } = require("node:stream/promises");

const source = new pg.Client({ connectionString: sourceUrl, ssl: { rejectUnauthorized: false } });
const target = new pg.Client({ connectionString: targetUrl, ssl: { rejectUnauthorized: false } });
await source.connect();
await target.connect();
await source.query("set statement_timeout = '600s'");
await target.query("set statement_timeout = '600s'");

const q = (client, text, params) => client.query(text, params).then((r) => r.rows);

const tables = (await q(target, `select table_name from information_schema.tables
  where table_schema='public' and table_type='BASE TABLE' order by table_name`)).map((r) => r.table_name);

const columnsOf = async (client, table) =>
  (await q(client, `select column_name from information_schema.columns
     where table_schema='public' and table_name=$1 and is_generated <> 'ALWAYS'
     order by ordinal_position`, [table])).map((r) => r.column_name);

const layout = new Map();
for (const table of tables) {
  const [targetCols, sourceCols] = [await columnsOf(target, table), await columnsOf(source, table)];
  if ([...targetCols].sort().join(",") !== [...sourceCols].sort().join(",")) fail(`column set differs for ${table}`);
  layout.set(table, targetCols);
}

const countsOf = async (client) => {
  const out = {};
  for (const table of tables) {
    const [{ n }] = await q(client, `select count(*)::bigint n from public."${table}"`);
    out[table] = Number(n);
  }
  return out;
};

const totals = async (client) => {
  const [row] = await q(client, `select
    (select round(coalesce(sum(debit),0),2) from public.journal_lines) dr,
    (select round(coalesce(sum(credit),0),2) from public.journal_lines) cr,
    (select round(coalesce(sum(quantity_in-quantity_out),3),0) from public.stock_movements) qty,
    (select round(coalesce(sum(inventory_value),2),0) from public.inventory_valuation) value,
    (select round(coalesce(sum(case when a.account_code='1200' then l.debit-l.credit end),0),2)
       from public.journal_lines l join public.chart_of_accounts a on a.id=l.account_id) ar,
    (select round(coalesce(sum(case when a.account_code='2100' then l.debit-l.credit end),0),2)
       from public.journal_lines l join public.chart_of_accounts a on a.id=l.account_id) ap`);
  return row;
};

const sourceCounts = await countsOf(source);
const sourceTotals = await totals(source);
const targetCounts = await countsOf(target);
const sourceTotal = Object.values(sourceCounts).reduce((a, b) => a + b, 0);
console.log(`Mode: ${execute ? "EXECUTE" : "DRY RUN (no writes)"}`);
console.log(`Source Test rows: ${sourceTotal} across ${tables.length} tables`);
console.log(`Target Production rows now: ${Object.values(targetCounts).reduce((a, b) => a + b, 0)}`);
console.log("Test totals:", sourceTotals);
if (!execute) {
  console.log("\nLargest tables to load:");
  for (const [table, n] of Object.entries(sourceCounts).sort((a, b) => b[1] - a[1]).slice(0, 12)) {
    console.log(`  ${String(n).padStart(6)}  ${table}  (production now ${targetCounts[table]})`);
  }
  await source.end();
  await target.end();
  console.log("\nDry run finished — nothing written.");
  process.exit(0);
}

// --- auth users / identities that Production is missing -------------------
const userCols = (await q(target, `select column_name from information_schema.columns
  where table_schema='auth' and table_name='users' and is_generated <> 'ALWAYS'
  order by ordinal_position`)).map((r) => r.column_name);
const identCols = (await q(target, `select column_name from information_schema.columns
  where table_schema='auth' and table_name='identities' and is_generated <> 'ALWAYS'
  order by ordinal_position`)).map((r) => r.column_name);

const sourceUsers = await q(source, `select ${userCols.map((c) => `"${c}"`).join(",")} from auth.users`);
const sourceIdentities = await q(source, `select ${identCols.map((c) => `"${c}"`).join(",")} from auth.identities`);
const existingUserIds = new Set((await q(target, `select id from auth.users`)).map((r) => r.id));
const existingIdentities = new Set((await q(target, `select id from auth.identities`)).map((r) => r.id));
const legacyUser = (await q(target, `select id, email from auth.users where email <> all($1::text[]) limit 1`,
  [sourceUsers.map((u) => u.email)]))[0];
const legacyUserId = legacyUser?.id;

const insertRows = async (client, schema, table, cols, rows) => {
  for (const row of rows) {
    const params = cols.map((c, i) => `$${i + 1}`);
    await client.query(
      `insert into ${schema}.${table} (${cols.map((c) => `"${c}"`).join(",")}) values (${params.join(",")})`,
      cols.map((c) => row[c]),
    );
  }
};

await target.query("begin");
try {
  await target.query("select set_config('erp.clone', 'on', true)");
  await target.query("set local session_replication_role = replica");

  const missingUsers = sourceUsers.filter((u) => !existingUserIds.has(u.id));
  await insertRows(target, "auth", "users", userCols, missingUsers);
  const missingIdentities = sourceIdentities.filter((i) => !existingIdentities.has(i.id));
  await insertRows(target, "auth", "identities", identCols, missingIdentities);
  console.log(`auth: +${missingUsers.length} users, +${missingIdentities.length} identities`);

  // --- wipe and load every public table --------------------------------
  await target.query("delete from private.manager_import_manufacturing_costs");
  await target.query(`truncate table ${tables.map((t) => `public."${t}"`).join(", ")} cascade`);

  for (const table of tables) {
    if (!sourceCounts[table]) continue;
    const cols = layout.get(table);
    const columnList = cols.map((c) => `"${c}"`).join(",");
    await pipeline(
      source.query(copyTo(`copy (select ${columnList} from public."${table}") to stdout with (format csv)`)),
      target.query(copyFrom(`copy public."${table}" (${columnList}) from stdin with (format csv)`)),
    );
  }
  console.log("public data copied");

  // --- keep the pre-existing Production login usable -------------------
  if (legacyUserId) {
    const admin = (await q(target, `select * from public.profiles
      where id in (select user_id from public.user_roles where role_id in (select id from public.roles where code='super_admin'))
      order by created_at limit 1`))[0];
    if (admin) {
      const profileCols = Object.keys(admin).filter((c) => !["id", "username", "email"].includes(c));
      await target.query(
        `insert into public.profiles (id, ${profileCols.map((c) => `"${c}"`).join(",")}, username, email)
         values ($1, ${profileCols.map((_, i) => `$${i + 2}`).join(",")}, $${profileCols.length + 2}, $${profileCols.length + 3})
         on conflict (id) do nothing`,
        [legacyUserId, ...profileCols.map((c) => admin[c]), LEGACY_USERNAME, legacyUser.email],
      );
      await target.query(
        `insert into public.user_roles (user_id, role_id)
         select $1, role_id from public.user_roles where user_id = $2
         on conflict do nothing`,
        [legacyUserId, admin.id],
      );
      console.log(`kept existing Production login as profile ${LEGACY_USERNAME}`);
    }
  }

  // --- sequences (only if a table uses serial defaults) ----------------
  const serials = await q(target, `select table_name, column_name from information_schema.columns
    where table_schema='public' and column_default like 'nextval(%'`);
  for (const { table_name, column_name } of serials) {
    await target.query(`select setval(pg_get_serial_sequence('public."${table_name}"','${column_name}'),
      coalesce((select max("${column_name}") from public."${table_name}"), 1),
      (select max("${column_name}") from public."${table_name}") is not null)`);
  }

  // --- verification ----------------------------------------------------
  const afterCounts = await countsOf(target);
  const extraRows = new Set(["profiles", "user_roles"]); // +1 profile/role for the pre-existing Production login
  const mismatched = tables.filter((t) => afterCounts[t] !== sourceCounts[t] && !extraRows.has(t));
  if (mismatched.length) throw new Error(`row counts differ: ${mismatched.map((t) => `${t} ${afterCounts[t]}/${sourceCounts[t]}`).join(", ")}`);
  const afterTotals = await totals(target);
  for (const key of ["dr", "cr", "qty", "value", "ar", "ap"]) {
    if (String(afterTotals[key]) !== String(sourceTotals[key])) {
      throw new Error(`total ${key} differs: production ${afterTotals[key]} vs test ${sourceTotals[key]}`);
    }
  }
  await target.query(`insert into public.audit_log (action, entity_type, after_data)
    values ('production_clone_from_test','database', jsonb_build_object(
      'rows', $1::int, 'tables', $2::int, 'totals', $3::jsonb, 'at', now()))`,
    [sourceTotal, tables.length, JSON.stringify(afterTotals)]);

  await target.query("commit");
  console.log("\nCommitted. Verification:");
  console.log("  totals:", afterTotals);
  console.log(`  rows loaded: ${Object.values(afterCounts).reduce((a, b) => a + b, 0)}`);
} catch (error) {
  await target.query("rollback");
  console.error(`\nAborted and rolled back: ${error.message}`);
  process.exitCode = 1;
} finally {
  await source.end();
  await target.end();
}
