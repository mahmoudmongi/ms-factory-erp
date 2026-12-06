import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const mobile = readFileSync("src/mobile-ux-overrides.css", "utf8");
const base = readFileSync("src/styles.css", "utf8");
const dashboard = readFileSync("src/modules/dashboard/DashboardPage.tsx", "utf8");
const main = readFileSync("src/main.tsx", "utf8");
const app = readFileSync("src/App.tsx", "utf8");

assert.match(main, /import "\.\/styles\.css";\s*import "\.\/mobile-ux-overrides\.css";/, "Mobile overrides must load after base styles");
assert.match(app,/localStorage\\.getItem\\("ms-factory-sidebar-mode"\\)/,"Sidebar mode must persist between reloads");
assert.match(app,/sidebar-mode-menu/,"Sidebar must expose the three-line menu with explicit display modes");
assert.match(app,/Keep sidebar open|تثبيت القائمة/,"Sidebar must support a pinned open mode");
assert.match(app,/Collapse sidebar|طي القائمة/,"Sidebar must support a collapsed mode");
assert.match(app,/Hide sidebar|إخفاء القائمة/,"Sidebar must support a hidden mode");
assert.match(app,/<a key=\\{key\\} href=\\{\\`\\?page=\\$\\{encodeURIComponent\\(key\\)\\}\\`\\} target="_blank"/,"Navigation items must expose a real new-tab URL");
assert.match(app,/e\\.button===0[^}]*openPageInTab\\(key\\)/,"Normal left click must stay inside the SPA");

assert.match(mobile, /grid-template-rows:\s*64px\s+minmax\(0,1fr\)\s+calc\(62px\s*\+\s*env\(safe-area-inset-bottom\)\)/, "Mobile shell must reserve a dedicated bottom-nav row");
assert.match(mobile, /\.mobile-bottom-nav\s*\{[^}]*position:\s*relative/s, "Bottom navigation must stay in document flow");
assert.match(mobile, /\.mobile-bottom-nav\s*\{[^}]*grid-row:\s*3/s, "Bottom navigation must occupy the third shell row");
assert.match(mobile, /\.content\s*\{[^}]*height:\s*100%;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto/s, "Content must fill and scroll within the reserved viewport row");
assert.match(mobile, /inset-block:\s*64px\s+calc\(62px\s*\+\s*env\(safe-area-inset-bottom\)\)/, "Sidebar drawer must stop above the bottom navigation");
assert.doesNotMatch(base, /\.mobile-bottom-nav\s*\{\s*position:\s*fixed/, "Legacy fixed bottom navigation must not be reintroduced");
assert.match(dashboard, /className="[^"]*line-chart"/, "Dashboard must include a line chart");
assert.match(dashboard, /className="[^"]*grouped-chart"/, "Dashboard must include grouped bars");
assert.match(dashboard, /className="donut-chart"/, "Dashboard must include a donut chart");
assert.match(dashboard, /className="ranking-chart"/, "Dashboard must include ranking bars");
assert.ok(dashboard.includes('baseValue=Number(line.line_total)*salesInfo.exchangeRate'), "Ranking totals must be normalized to the organization base currency");
assert.ok(dashboard.includes("baseCurrency"), "Ranking charts must identify the currency used");
assert.match(base, /html\[data-theme="dark"\][\s\S]*?\.auth-screen/, "Dark theme must cover authentication surfaces");

console.log("Mobile layout, navigation overlap, chart variety and dark-theme guards passed.");
