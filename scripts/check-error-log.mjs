import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261210160000_error_logs.sql", "utf8");
const clearPolicyMigration = readFileSync("supabase/migrations/20261210170000_error_logs_clear_policy.sql", "utf8");
const logger = readFileSync("src/lib/errorLog.ts", "utf8");
const main = readFileSync("src/main.tsx", "utf8");
const boundary = readFileSync("src/components/WorkspaceErrorBoundary.tsx", "utf8");
const serviceWorker = readFileSync("public/sw.js", "utf8");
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
assert.match(clearPolicyMigration, /error_logs_delete/);
assert.match(clearPolicyMigration, /has_any_permission\(array\['settings\.view', 'settings\.manage'\]\)/i);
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
assert.match(main, /vite:preloadError/, "A stale lazy chunk after deployment must trigger a guarded one-time app reload.");
assert.match(main, /ms-factory-chunk-reload-at/, "Chunk reload recovery must be throttled to avoid reload loops.");
assert.match(boundary, /classifyError\(error\.message\)\.category === "chunk-load"/, "Chunk-load failures must be distinguished from application runtime errors.");
assert.match(boundary, /chunkLoadFailed \? window\.location\.reload\(\)/, "The workspace retry action must hard-reload stale chunk failures.");
assert.match(serviceWorker, /fetch\(request, \{ cache: "no-store" \}\)/, "Online navigations must bypass stale cached HTML after a deployment.");
assert.match(main, /logAppError\(error, "service-worker"\)/);
assert.match(boundary, /logAppError\(error, "react-boundary"/);
assert.match(app, /<WorkspaceErrorBoundary title=\{isArabic\?"مساحة العمل"/);

// --- Settings integration ONLY (never the sidebar navigation).
assert.match(settings, /const ErrorLogsPage\s*=\s*lazy\(\s*\(\)\s*=>\s*import\("\.\/ErrorLogsPage"\)\s*\)/, "Error logs must load lazily as a Settings tab (not eagerly in the settings chunk)");
assert.match(settings, /"errorLogs"/);
assert.match(settings, /سجل الأخطاء/);
assert.match(settings, /\.\.\.\(canManageSettings\?\[.*errorLogs.*\]:\[\]\)/s);
assert.doesNotMatch(app, /errorLogs/);

// --- Review screen: list, search/filter, details modal (view-only; the daily
// task fixes and clears, so there is deliberately no clear button here).
assert.match(page, /from\("error_logs"\)\.select/);
assert.doesNotMatch(page, /confirmClearOpen/);
assert.doesNotMatch(page, /clearAll/);
assert.doesNotMatch(page, /Trash2/);
assert.doesNotMatch(page, /canClear/);
assert.match(page, /PlaceholderSelect/);
assert.match(page, /DateRangeFilter/);
assert.match(page, /postgres_changes/);
assert.match(page, /function explainError/);
assert.match(page, /function screenNameFor/);
assert.match(page, /translations\[language\]/);
assert.match(page, /شرح الخطأ بلغة بسيطة/);
assert.match(page, /explainTitle/);
assert.match(logger, /setTimeout\(\(\) => \{ void logAppError/);
assert.doesNotMatch(page, /<pre/);
assert.doesNotMatch(page, /t\.stack/);
assert.match(page, /const groups = useMemo/);
assert.match(page, /مرات التكرار/);
assert.match(page, /totalDistinct/);
assert.match(page, /للاطّلاع فقط/);
assert.match(page, /error-logs-page/);
assert.match(page, /totalOccurrences/);
assert.match(page, /meridiem/);
const polish = readFileSync("src/ux-polish.css", "utf8");
assert.match(polish, /\.error-logs-page \.report-filters \{ display: flex;/);
assert.match(polish, /\.error-logs-page \.erp-period-filter \{ flex: 1 1 100%;/);

console.log("Error log contracts passed: uncaught programming errors are recorded in error_logs with dedupe + offline queue, aggregated with occurrence counters in a view-only Settings section with plain-language explanations; the daily 5 AM Cairo task reviews, fixes and clears them.");
