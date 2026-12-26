// Read-only drift report between supabase/migrations and a live database.
//
// The migration ledger cannot answer "what is applied?" because the history was
// renumbered, so this script judges each migration by the objects it creates:
// every marker present => applied, none => absent, some => partial.
// Data-only migrations (inserts/updates with no DDL) are reported as unverifiable.
//
// Usage: npm install --no-save pg
//        DB_URL=postgres://... node scripts/migration-drift-report.mjs [--json out.json]
//
// A marker missing does not prove a migration never ran: later migrations drop
// and recreate objects, so treat `absent`/`partial` as "investigate", not "apply".
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

let pg;
try {
  pg = (await import("pg")).default;
} catch {
  console.error("This report needs the pg driver: npm install --no-save pg");
  process.exit(1);
}

const migrationsDir = "supabase/migrations";
const jsonIndex = process.argv.indexOf("--json");
const jsonPath = jsonIndex > 0 ? process.argv[jsonIndex + 1] : null;

function markers(sql) {
  const found = [];
  const push = (kind, name, extra) => {
    if (name) found.push({ kind, name: name.toLowerCase(), extra: (extra || "").toLowerCase() });
  };
  for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+([a-z_][\w]*\.[a-z_][\w]*)\s*\(/gi)) push("function", m[1]);
  for (const m of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([a-z_][\w]*\.[a-z_][\w]*)/gi)) push("table", m[1]);
  for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?view\s+([a-z_][\w]*\.[a-z_][\w]*)/gi)) push("view", m[1]);
  for (const m of sql.matchAll(/create\s+trigger\s+([a-z_][\w]*)/gi)) push("trigger", m[1]);
  for (const m of sql.matchAll(/create\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?([a-z_][\w]*)/gi)) push("index", m[1]);
  for (const m of sql.matchAll(/create\s+policy\s+([a-z_][\w]*)\s+on\s+([a-z_][\w]*\.[a-z_][\w]*)/gi)) push("policy", m[1], m[2]);
  for (const m of sql.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?([a-z_][\w]*\.[a-z_][\w]*)\s+add\s+column\s+(?:if\s+not\s+exists\s+)?([a-z_][\w]*)/gi)) {
    push("column", `${m[1]}.${m[2]}`);
  }
  return found;
}

const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
const parsed = files.map((file) => {
  const sql = readFileSync(`${migrationsDir}/${file}`, "utf8");
  return { file, version: file.split("_")[0], name: file.replace(/^\d+_/, "").replace(/\.sql$/, ""), markers: markers(sql) };
});

const client = new pg.Client({ connectionString: process.env.DB_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
const exists = new Set();
for (const row of (await client.query("select n.nspname||'.'||p.proname as fn from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname not in ('pg_catalog','information_schema')")).rows) {
  exists.add(`function:${row.fn.toLowerCase()}`);
}
for (const row of (await client.query("select table_schema||'.'||table_name as t from information_schema.tables where table_schema not in ('pg_catalog','information_schema')")).rows) exists.add(`table:${row.t.toLowerCase()}`);
for (const row of (await client.query("select table_schema||'.'||table_name as v from information_schema.views where table_schema not in ('pg_catalog','information_schema')")).rows) exists.add(`view:${row.v.toLowerCase()}`);
for (const row of (await client.query("select tgname from pg_trigger where not tgisinternal")).rows) exists.add(`trigger:${row.tgname.toLowerCase()}`);
for (const row of (await client.query("select indexname from pg_indexes where schemaname not in ('pg_catalog','information_schema')")).rows) exists.add(`index:${row.indexname.toLowerCase()}`);
for (const row of (await client.query("select policyname, schemaname||'.'||tablename as t from pg_policies")).rows) exists.add(`policy:${row.policyname.toLowerCase()}@${row.t.toLowerCase()}`);
for (const row of (await client.query("select table_schema||'.'||table_name||'.'||column_name as c from information_schema.columns where table_schema not in ('pg_catalog','information_schema')")).rows) exists.add(`column:${row.c.toLowerCase()}`);

const { rows: ledgerRows } = await client.query("select version from supabase_migrations.schema_migrations");
const ledger = new Set(ledgerRows.map((r) => r.version));
await client.end();

const report = { applied: [], absent: [], partial: [], unverifiable: [], ledgerOnly: [...ledger].filter((v) => !parsed.some((p) => p.version === v)) };
const key = (m) => `${m.kind}:${m.name}${m.extra ? "@" + m.extra : ""}`;
for (const migration of parsed) {
  const present = migration.markers.filter((m) => exists.has(key(m))).length;
  const entry = { version: migration.version, file: migration.file, markers: migration.markers.length, present, inLedger: ledger.has(migration.version) };
  if (!migration.markers.length) report.unverifiable.push(entry);
  else if (present === migration.markers.length) report.applied.push(entry);
  else if (present === 0) report.absent.push(entry);
  else report.partial.push({ ...entry, missing: migration.markers.filter((m) => !exists.has(key(m))).map(key) });
}

const summary = Object.fromEntries(Object.entries(report).map(([k, v]) => [k, v.length]));
console.log("migrations:", parsed.length, "summary:", JSON.stringify(summary));
console.log("ledger rows:", ledger.size, "ledger-only stamps:", report.ledgerOnly.length);
for (const key of ["absent", "partial"]) {
  if (!report[key].length) continue;
  console.log(`\n${key} (${report[key].length}):`);
  for (const item of report[key].slice(0, 25)) {
    console.log(`  ${item.version} ${item.file.slice(15)} ${item.present}/${item.markers}${item.missing ? " missing " + item.missing.slice(0, 3).join(",") : ""}`);
  }
}
if (jsonPath) {
  writeFileSync(jsonPath, JSON.stringify(report, null, 1));
  console.log("report written:", jsonPath);
}
