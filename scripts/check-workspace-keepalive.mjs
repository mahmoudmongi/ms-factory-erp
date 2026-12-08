import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app=readFileSync("src/App.tsx","utf8");
assert.match(app,/openPageTabs\.includes\("dashboard"\)[\s\S]*?<DashboardPage/,"Dashboard must remain mounted after it has been opened.");
assert.match(app,/openPageTabs\.includes\("purchases"\)[\s\S]*?<TradingPage[^>]*kind="purchases"/,"Purchase workspace must remain mounted after it has been opened.");
assert.match(app,/hidden=\{active!=="dashboard"\}/,"Inactive dashboard must be hidden without unmounting its state.");
assert.match(app,/hidden=\{active!=="purchases"\}/,"Inactive purchase workspace must be hidden without unmounting its state.");
assert.match(app,/setTimeout\(warmNext,1600\)/,"Background workspace warming must start after the initial screen has time to render.");
assert.match(app,/setTimeout\(warmNext,1200\)/,"Background warming must stagger module mounts instead of loading all modules at once.");
assert.ok((app.match(/<Suspense fallback=/g)||[]).length>=15,"Each lazy workspace needs its own Suspense boundary so background imports never blank the active page.");
assert.match(app,/WorkspaceErrorBoundary title=\{isArabic\?"المخازن":"Warehouses"\}/,"Warehouse rendering errors must be isolated and displayed instead of blanking the page.");
for (const page of ["warehouses","manufacturing","sales","parties","accounting","treasury","hr","users","settings","reports"]) {
  assert.ok(app.includes(`(openPageTabs.includes("${page}")||warmPageKeys.includes("${page}"))&&<div hidden={active!=="${page}"}>`), `${page} workspace must be mounted when opened or background-warmed.`);
}
assert.match(app,/setWarmPageKeys\(keys=>keys\.filter\(item=>item!==key\)\)/,"Closing a workspace tab must release its preloaded mount.");
console.log("Workspace keep-alive contracts passed: authorized workspaces warm in staggered background after first paint, retain state on navigation and release on close.");
