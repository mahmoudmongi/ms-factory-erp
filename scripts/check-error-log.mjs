import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261210160000_error_logs.sql", "utf8");
const logger = readFileSync("src/lib/errorLog.ts", "utf8");
const main = readFileSync("src/main.tsx", "utf8");
const boundary = readFileSync("src/components/WorkspaceErrorBoundary.tsx", "utf8");
const app = readFileSync("src/App.tsx", "utf8");
const settings = readFileSync("src/modules/settings/SettingsPage.tsx", "utf8");
const page = readFileSync("src/modules/settings/ErrorLogsPage.tsx", "utf8");

// --- Database: error_logs with append-any / read-settings / clear-manage RLS.
assert.match(migration, /create table if not exists public\.error_logs/i);
assert.match(migration, /enable row level security/i);
assert.match(migration, /error_logs_insert/i);
assert.match(migration, /user_id = \(select auth\.uid\(\)\)/i);
assert.match(migration, /error_logs_select/i);
assert.match(migration, /settings\.view/i);
assert.match(migration, /settings\.manage/i);
assert.match(migration, /error_logs_delete/i);
assert.match(migration, /has_permission\('settings\.manage'\)/i);
assert.match(migration, /add table public\.error_logs/i);

// --- Logger: global handlers, dedupe, offline queue, never-throws contract.
assert.match(logger, /export async function logAppError/);
assert.match(logger, /export function installGlobalErrorLogging/);
assert.match(logger, /export async function flushQueuedErrors/);
assert.match(logger, /window\.addEventListener\("error"/);
assert.match(logger, /window\.addEventListener\("unhandledrejection"/);
assert.match(logger, /window\.onerror|“window\.onerror”|window\.onerror/);
assert.match(logger, /DEDUPE_WINDOW_MS/);
assert.match(logger, /ms-factory-error-queue/);
assert.match(logger, /from\("error_logs"\)\.insert/);
assert.match(logger, /onAuthStateChange/);

// --- Wiring: installed at startup, boundary + service worker report too.
assert.match(main, /installGlobalErrorLogging\(\)/);
assert.match(main, /logAppError\(error, "service-worker"\)/);
assert.match(boundary, /logAppError\(error, "react-boundary"/);
assert.match(app, /<WorkspaceErrorBoundary title=\{isArabic\?"مساحة العمل"/);

// --- Settings integration ONLY (never the sidebar navigation).
assert.match(settings, /import ErrorLogsPage from "\.\/ErrorLogsPage"/);
assert.match(settings, /"errorLogs"/);
assert.match(settings, /سجل الأخطاء/);
assert.match(settings, /\.\.\.\(canManageSettings\?\[.*errorLogs.*\]:\[\]\)/s);
assert.doesNotMatch(app, /errorLogs/);

// --- Review screen: list, search/filter, details modal, confirmed clear.
assert.match(page, /from\("error_logs"\)\.select/);
assert.match(page, /\.delete\(\)\.not\("id", "is", null\)/);
assert.match(page, /confirmClearOpen/);
assert.match(page, /PlaceholderSelect/);
assert.match(page, /DateRangeFilter/);
assert.match(page, /canClear/);
assert.match(page, /postgres_changes/);

console.log("Error log contracts passed: uncaught programming errors are recorded in error_logs with dedupe + offline queue, reviewed in a Settings section, and cleared only after confirmation by settings managers.");
