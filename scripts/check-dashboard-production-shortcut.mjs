import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync("src/App.tsx", "utf8");
const shortcuts = readFileSync("src/lib/dashboardShortcuts.ts", "utf8");
const production = readFileSync("src/modules/production/InternalProductionPage.tsx", "utf8");

assert.match(shortcuts, /key:\s*"productionOrder",\s*page:\s*"manufacturing",\s*action:\s*"productionOrder"/,
  "Dashboard production shortcut must target manufacturing with the productionOrder intent");
assert.match(app, /if\(shortcutKey\)\{if\(shortcutKey==="productionOrder"\)setProductionTab\("inHouse"\);setCreateIntent\(shortcutKey\);setShortcutOverlay\(/,
  "Production shortcut overlay must select the in-house tab before dispatching the create intent");
assert.match(app, /const \[productionTab,\s*setProductionTab\].*\("subcontracting"\)/,
  "Test must continue to protect against the default subcontracting tab masking the production shortcut");
assert.match(production, /useCreateIntent\("productionOrder",\s*\(\)\s*=>\s*\{\s*if\s*\(!isActive\)\s*return\s*false;\s*setTab\("orders"\);\s*openOrder\(\);\s*\}\)/,
  "In-house production page must consume the productionOrder intent and open the order form");

console.log("Dashboard production shortcut routing: PASS");
