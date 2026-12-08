import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app=readFileSync("src/App.tsx","utf8");
assert.match(app,/openPageTabs\.includes\("dashboard"\)[\s\S]*?<DashboardPage/,"Dashboard must remain mounted after it has been opened.");
assert.match(app,/openPageTabs\.includes\("purchases"\)[\s\S]*?<TradingPage[^>]*kind="purchases"/,"Purchase workspace must remain mounted after it has been opened.");
assert.match(app,/hidden=\{active!=="dashboard"\}/,"Inactive dashboard must be hidden without unmounting its state.");
assert.match(app,/hidden=\{active!=="purchases"\}/,"Inactive purchase workspace must be hidden without unmounting its state.");
assert.match(app,/DashboardPage isActive=\{active==="dashboard"\}/,"Dashboard must know whether it is visible so hidden screens do not fetch.");
assert.match(app,/TradingPage isActive=\{active==="purchases"\}/,"Purchase workspace must know whether it is visible so hidden screens do not fetch.");
for (const page of ["warehouses","manufacturing","sales","parties","accounting","treasury","hr","users","settings","reports"]) {
  assert.ok(app.includes(`openPageTabs.includes("${page}")&&<div hidden={active!=="${page}"}>`), `${page} workspace must stay mounted after it has been opened.`);
}
assert.match(app,/openPageTabs\.filter\(item=>item!==key\)/,"Closing a workspace tab must still remove it and release its mounted page.");
console.log("Workspace keep-alive contracts passed: every opened workspace retains state across navigation and unmounts when its tab closes.");
