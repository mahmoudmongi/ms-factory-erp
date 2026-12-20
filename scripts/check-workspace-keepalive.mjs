import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app=readFileSync("src/App.tsx","utf8");
assert.match(app,/workspaceTabs\.some\(tab=>tab\.page==="dashboard"\)[\s\S]*?<DashboardPage/,"Dashboard must remain mounted while a tab entry shows it.");
assert.match(app,/workspaceTabs\.some\(tab=>tab\.page==="purchases"\)[\s\S]*?<TradingPage[^>]*kind="purchases"/,"Purchase workspace must remain mounted while a tab entry shows it.");
assert.match(app,/hidden=\{active!=="dashboard"\}/,"Inactive dashboard must be hidden without unmounting its state.");
assert.match(app,/hidden=\{active!=="purchases"\}/,"Inactive purchase workspace must be hidden without unmounting its state.");
assert.doesNotMatch(app,/warmNext/,"Workspaces must NOT be background-warmed at login: mounting every module fired ~100 database requests before the user opened any screen (login slowness + data consumption). Modules load lazily on first visit.");
assert.doesNotMatch(app,/import\("\.\/modules\/products\/ProductsPage"\)[\s\S]*?import\("\.\/modules\/dashboard\/DashboardPage"\)\]\.forEach/,"Lazy workspace chunks must NOT be prefetched at login; each module downloads only when opened.");
assert.ok((app.match(/<Suspense fallback=/g)||[]).length>=15,"Each lazy workspace needs its own Suspense boundary so background imports never blank the active page.");
assert.match(app,/WorkspaceErrorBoundary title=\{isArabic\?"المخازن":"Warehouses"\}/,"Warehouse rendering errors must be isolated and displayed instead of blanking the page.");
for (const [tab, title] of [
  ["inHouse", "In-house manufacturing"],
  ["subcontracting", "Subcontracting"],
  ["externalStages", "External operations"],
  ["quality", "Quality & rework"],
]) {
  const panel = new RegExp(`<VisitedPanel active=\\{productionTab===\"${tab}\"\\}><WorkspaceErrorBoundary title=\\{isArabic\\?\"[^\"]+\":\"${title}\"\\} language=\\{language\\}><Suspense fallback=\\{loading\\}>`);
  assert.match(app, panel, `${title} must have its own error boundary so a tab crash does not blank the whole workspace.`);
}
for (const page of ["warehouses","manufacturing","sales","parties","accounting","treasury","hr","users","settings","reports"]) {
  assert.ok(app.includes(`(workspaceTabs.some(tab=>tab.page==="${page}")||active==="${page}")&&<div hidden={active!=="${page}"}>`), `${page} workspace must mount while any tab entry shows it (or it is active) and stay mounted (hidden) until its last tab closes.`);
}
assert.ok(app.includes("function navigatePage("), "Left-click navigation must rename the active tab entry in place.");
assert.ok(app.includes("function openPageInTab("), "Middle-click must open a NEW separate tab entry.");
assert.ok(app.includes("onAuxClick")&&app.includes("e.button===1"), "Middle-click must open a separate tab via onAuxClick.");
assert.doesNotMatch(app,/warmPageKeys/,"The never-populated warmPageKeys branch must stay removed; closing a tab unmounts its page via workspaceTabs.");
assert.ok(app.includes("tabs.filter(tab=>tab.id!==id)"),"Closing a workspace tab must release its mount from workspaceTabs.");
console.log("Workspace keep-alive contracts passed: workspaces load lazily on first visit (no login warming/prefetch), retain state on navigation and release on close.");
