import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dashboard = readFileSync("src/modules/dashboard/DashboardPage.tsx", "utf8");
const coreReady = dashboard.indexOf('setRecent((d.data||[]) as DocumentRow[]);');
const firstPaint = dashboard.indexOf('setLoading(false);', coreReady);
const finance = dashboard.indexOf('rpc("dashboard_finance_summary"');
const treasuryWait = dashboard.indexOf('=await treasuryPromise');

assert.ok(coreReady >= 0, "Dashboard core recent documents must be loaded");
assert.ok(firstPaint > coreReady, "Dashboard must reveal after core counts and recent documents are assigned");
assert.ok(finance > firstPaint, "Slow finance aggregate must not block the first dashboard paint");
assert.match(dashboard.slice(firstPaint, finance), /await new Promise\(resolve=>setTimeout\(resolve,60\)\);/, "The browser must receive a short paint opportunity before background dashboard requests continue.");
assert.ok(treasuryWait > firstPaint, "Slow treasury aggregation must not block the first dashboard paint");
assert.ok(dashboard.includes('setLoading(false);'), "Loading state must still be cleared on completion and failure");

console.log("Dashboard progressive first paint: PASS");
