import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const app = readFileSync("src/App.tsx", "utf8");
const erp = readFileSync("src/lib/erp.ts", "utf8");
const dashboard = readFileSync("src/modules/dashboard/DashboardPage.tsx", "utf8");
const salesPage = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
const purchasePage = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const tradingPage = readFileSync("src/modules/trading/TradingPage.tsx", "utf8");
const hrPage = readFileSync("src/modules/hr/HRPage.tsx", "utf8");
const indexHtml = readFileSync("index.html", "utf8");

// --- Login must load only the opening screen -------------------------------
// Measured live before the fix: ~102 Supabase requests across 32 tables and
// 16 hidden workspace roots mounted within seconds of sign-in, because every
// authorized module was background-mounted (warming) and every JS chunk was
// prefetched. Both mechanisms are banned here.
assert.doesNotMatch(app, /warmNext/, "No background workspace warming at login.");
assert.doesNotMatch(app, /setWarmPageKeys\(current=>current\.includes\(key\)\?\[/, "Warming must not append unvisited workspaces to the mounted set.");
assert.doesNotMatch(app, /\]\.forEach\(load=>\{void load\(\)\.catch/, "No prefetch-all-chunks loop at login.");
assert.match(app, /function openPageInTab\(key:TranslationKey\)\{const id=\+\+workspaceTabSeqRef\.current;setWorkspaceTabs/, "Workspaces load lazily through openPageInTab (new tab entry) on first visit.");
assert.match(app, /clearErpScopeCache\(\)/, "Auth boundaries must clear the cached ERP scope.");
assert.match(app, /prefsSyncBaselineRef/, "Preferences loaded at login must establish a sync baseline instead of being written straight back to the profile.");
assert.match(app, /if \(prefsSyncBaselineRef\.current === serialized\) return;/, "Unchanged preferences must not be re-written to the profile on login.");

// --- Scope resolution: local session + in-memory cache ---------------------
assert.doesNotMatch(erp, /auth\.getUser\(\)/, "getErpScope must not call auth.getUser() (a network round-trip) on every module load.");
assert.match(erp, /supabase\.auth\.getSession\(\)/, "Scope user id must come from the local session.");
assert.match(erp, /let scopeCache/, "Resolved scope must be cached in memory per user + preferred branch.");
assert.match(erp, /export function clearErpScopeCache/, "Scope cache must be clearable on auth boundaries.");
assert.match(erp, /scopeCache\?\.key === key/, "Cached scope is reused only for the same user and branch selection.");

// --- Dashboard: first paint before heavy snapshots, sane cache TTL ---------
assert.match(dashboard, /ttlMs:120_000/, "Dashboard query cache TTL must be 120s, not 15s (realtime invalidation still forces fresh data).");
assert.doesNotMatch(dashboard, /ttlMs:15_000/, "15s dashboard TTL caused refetch storms on every navigation/realtime tick.");
const dashboardCoreReady = dashboard.indexOf('setRecent(recentDocs);');
const dashboardFirstPaint = dashboard.indexOf("setLoading(false);", dashboardCoreReady);
const dashboardFinance = dashboard.indexOf('indicators.financeDisplay(');
const dashboardTreasuryWait = dashboard.indexOf("=await treasuryPromise");
assert.ok(dashboardCoreReady >= 0 && dashboardFirstPaint > dashboardCoreReady, "Dashboard must reveal after core counts and recent documents are assigned.");
assert.ok(dashboardFinance > dashboardFirstPaint && dashboardTreasuryWait > dashboardFirstPaint, "Slow finance and treasury aggregates must not block the first dashboard paint.");
assert.doesNotMatch(dashboard, /organizationForStock\]?=await Promise\.all\(\[[\s\S]*?supabase\.from\("organizations"\)/, "Dashboard must reuse the already-fetched organization instead of querying it twice per load.");

// --- Startup splash: program identity, company branding from Settings ------
assert.match(indexHtml, /ms-factory-branding/, "Startup splash must read the company branding cached from Settings.");
assert.match(indexHtml, /--splash-primary:#2859bd/, "Startup splash bar must use the program primary color (light theme token).");
assert.doesNotMatch(indexHtml, /#d5b36a/, "Startup splash must not use the old gold bar color.");
assert.doesNotMatch(indexHtml, /linear-gradient\(160deg, #14213d/, "Startup splash must not use the old separate navy gradient.");

// --- Scope priming: login validation seeds the cache -----------------------
assert.match(erp, /export function primeErpScopeCache/, "A validated scope must be primeable into the cache by the login flow.");
assert.match(app, /primeErpScopeCache\(\{ organizationId: selectedBranchRow\.organization_id/, "App.tsx must prime the scope cache with the branch validated during access check.");
assert.match(app, /erp-org-branding:\$\{scope\.organizationId\}/, "App branding must reuse one scoped cache entry instead of re-reading organizations on every auth/branch re-render.");
assert.match(app, /\[session\?\.user\.id, activeBranchId, accessRetryNonce\]/, "Access/branch checks must key on the session user id, not the session object identity.");
assert.match(app, /prefsServerRef/, "Preference saves must merge over the login snapshot instead of re-selecting profiles.ui_preferences before every update.");
const columnPicker=readFileSync("src/components/TableColumnPicker.tsx","utf8");
assert.match(app, /`erp-preferences:\$\{session\.user\.id\}`/,"App preferences must read through the shared scoped cache so StrictMode and the column picker reuse one profiles query.");
assert.match(columnPicker, /`erp-preferences:\$\{scope\.userId\}`/,"TableColumnPicker must reuse the shared preferences cache entry instead of re-reading profiles on every mount.");

// --- TradingPage: orders data only when the orders tab is opened -----------
assert.doesNotMatch(tradingPage, /useEffect\(\(\)=>\{void load\(\);\},\[language,kind\]\);/, "TradingPage must not load orders data unconditionally on mount (default view is invoices).");
assert.match(tradingPage, /if\(!isActive\|\|view!=="orders"\)return;/, "TradingPage orders load must wait until the orders tab is actually opened.");
assert.match(tradingPage, /ordersLoadedKeyRef/, "TradingPage must load orders data only once per kind+language.");

// --- Invoice pages: no sequential waterfalls --------------------------------
// Purchases keep one parallel detail batch after phase 1. Sales renders the
// register from invoice_register right after stage 1 (page + counters), loads
// reference lists + variants/units in parallel afterwards, and fetches each
// invoice's lines/meta/settlement on demand when a row is opened or posted.
assert.match(purchasePage, /const \[variantResult,productUnitResult,meta,/, "PurchaseInvoicePage: variants/units/meta/lines/settlements must load in ONE parallel batch after phase 1.");
assert.doesNotMatch(purchasePage, /const variantResult=productIds\.length\?await cachedRows<Variant>/, "PurchaseInvoicePage: variants must not be awaited sequentially before product units.");
assert.match(salesPage, /const \[variantResult,productUnitResult\]=await Promise\.all\(\[/, "SalesInvoicePage: variants and product units must load in ONE parallel batch in stage 2.");
assert.doesNotMatch(salesPage, /const variantResult=productIds\.length\?await cachedRows<Variant>/, "SalesInvoicePage: variants must not be awaited sequentially before product units.");
const salesRowsSetter = ['setInvoices(invoiceRows);','setInvoices(mergedRows);'].map(token=>salesPage.indexOf(token)).filter(index=>index>=0);
assert.ok(salesRowsSetter.length>0 && Math.min(...salesRowsSetter) < salesPage.indexOf('const [p,pa,w,cur,unitResult,org,setup]') && Math.min(...salesRowsSetter) < salesPage.indexOf('const [variantResult,productUnitResult]'), "SalesInvoicePage: the register list must render as soon as stage 1 (register + counters) resolves, before reference lists and variants load.");
assert.match(salesPage, /async function fetchInvoiceDetail/, "SalesInvoicePage: invoice lines/meta/settlement must be fetched on demand for the opened or posted invoice.");

// --- HRPage: scope + one parallel batch, tolerant indexes preserved --------
assert.match(hrPage, /const scope=await getErpScope\(\);/, "HRPage must take the organization from the cached scope instead of branch->org sequential queries.");
assert.doesNotMatch(hrPage, /db\.from\("branches"\)\.select\("organization_id"\)/, "HRPage must not resolve branch->organization over the network at load.");
assert.match(hrPage, /const policyResult=results\[11\];/, "HRPage penalty policies must come from the parallel batch (index 11).");
assert.match(hrPage, /if\(ri===11\|\|ri===12\)continue;/, "HRPage tolerant results (policies/journals) must stay excluded from the strict error loop.");

// --- Errors must reach the user in Arabic, never as raw English text -------
// getDatabaseError maps Postgres/PostgREST/auth/browser failures to clear
// Arabic guidance; every screen must route its errors through it instead of
// displaying error.message directly.
function walkSources(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walkSources(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}
const rawErrorSites = [];
for (const file of [...walkSources("src/modules"), ...walkSources("src/components"), "src/App.tsx"]) {
  const src = readFileSync(file, "utf8");
  if (/set\w*Error\([^)]*\.message/.test(src) || /\{error\.message\}/.test(src)) rawErrorSites.push(file);
}
assert.deepEqual(rawErrorSites, [], "Every user-visible error must go through getDatabaseError (Arabic); displaying raw .message is banned.");
assert.doesNotMatch(erp, /return "تعذر تنفيذ العملية: " \+ message/, "Arabic fallback must not echo the raw English message.");
assert.match(erp, /حدث خطأ أثناء تنفيذ العملية/, "Arabic fallback must be a clear Arabic message (with error code).");
assert.match(erp, /بيانات الدخول غير صحيحة/, "Auth failures must be mapped to Arabic guidance.");

console.log("Login performance contracts passed: no login warming/prefetch, cached+primed scope from local session, dashboard first-paint-first with 120s cache, branded splash in program colors, lazy orders load, parallel invoice/HR phases, Arabic user errors via getDatabaseError (no raw .message sites).");
