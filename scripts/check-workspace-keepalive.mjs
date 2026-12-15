import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app=readFileSync("src/App.tsx","utf8");
assert.match(app,/openPageTabs\.includes\("dashboard"\)[\s\S]*?<DashboardPage/,"Dashboard must remain mounted after it has been opened.");
assert.match(app,/openPageTabs\.includes\("purchases"\)[\s\S]*?<TradingPage[^>]*kind="purchases"/,"Purchase workspace must remain mounted after it has been opened.");
assert.match(app,/hidden=\{active!=="dashboard"\}/,"Inactive dashboard must be hidden without unmounting its state.");
assert.match(app,/hidden=\{active!=="purchases"\}/,"Inactive purchase workspace must be hidden without unmounting its state.");
assert.doesNotMatch(app,/warmNext/,"Workspaces must NOT be background-warmed at login: mounting every module fired ~100 database requests before the user opened any screen (login slowness + data consumption). Modules load lazily on first visit.");
assert.doesNotMatch(app,/import\("\.\/modules\/products\/ProductsPage"\)[\s\S]*?import\("\.\/modules\/dashboard\/DashboardPage"\)\]\.forEach/,"Lazy workspace chunks must NOT be prefetched at login; each module downloads only when opened.");
assert.ok((app.match(/<Suspense fallback=/g)||[]).length>=15,"Each lazy workspace needs its own Suspense boundary so background imports never blank the active page.");
assert.match(app,/WorkspaceErrorBoundary title=\{isArabic\?"المخازن":"Warehouses"\}/,"Warehouse rendering errors must be isolated and displayed instead of blanking the page.");
for (const page of ["warehouses","manufacturing","sales","parties","accounting","treasury","hr","users","settings","reports"]) {
  assert.ok(app.includes(`(openPageTabs.includes("${page}")||active==="${page}")&&<div hidden={active!=="${page}"}>`), `${page} workspace must mount while active or workspace-pinned (middle-click) and stay mounted (hidden) until unpinned while inactive.`);
}
assert.ok(app.includes("function navigatePage("), "Left-click navigation must switch pages without pinning a workspace tab.");
assert.ok(app.includes("onAuxClick")&&app.includes("e.button===1"), "Middle-click must pin a workspace tab via onAuxClick.");
assert.doesNotMatch(app,/warmPageKeys/,"The never-populated warmPageKeys branch must stay removed; unpinning a tab unmounts it via openPageTabs.");
assert.ok(app.includes("openPageTabs.filter(item=>item!==key)"),"Closing a workspace tab must release its mount from openPageTabs.");
console.log("Workspace keep-alive contracts passed: workspaces load lazily on first visit (no login warming/prefetch), retain state on navigation and release on close.");
