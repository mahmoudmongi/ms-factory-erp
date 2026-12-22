import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync("src/App.tsx", "utf8");
const shortcuts = readFileSync("src/lib/dashboardShortcuts.ts", "utf8");
const production = readFileSync("src/modules/production/InternalProductionPage.tsx", "utf8");

assert.match(shortcuts, /key:\s*"productionOrder",\s*page:\s*"manufacturing",\s*action:\s*"productionOrder"/,
  "Dashboard production shortcut must target manufacturing with the productionOrder intent");
assert.match(app, /if\(shortcutKey\)\{if\(shortcutKey==="productionOrder"\)\{setProductionTab\("inHouse"\);void import\("\.\/modules\/production\/ProductionPage"\)\.catch\(\(\)=>undefined\);void import\("\.\/modules\/production\/InternalProductionPage"\)\.catch\(\(\)=>undefined\);\}setCreateIntent\(shortcutKey\);setShortcutOverlay\(/,
  "Production shortcut overlay must select the in-house tab before dispatching the create intent");
assert.match(app, /const \[productionTab,\s*setProductionTab\].*\("subcontracting"\)/,
  "Test must continue to protect against the default subcontracting tab masking the production shortcut");
assert.match(production, /const retryCreateIntent = useCreateIntent\("productionOrder",\s*\(\)\s*=>\s*\{\s*if\s*\(!isActive \|\| loading\)\s*return\s*false;\s*setTab\("orders"\);\s*(?:void )?openOrder\(\);\s*\}\)/,
  "In-house production page must consume the productionOrder intent and open the order form");

assert.match(production, /useEffect\(\(\)=>\{\s*if\(isActive && !loading\) retryCreateIntent\(\);\s*\},\[isActive,loading\]\)/,
  "The create intent must retry after production reference data and order count are loaded");
assert.match(production, /createOnly\?supabase\.from\("production_orders"\)\.select\("id",\{count:"exact",head:true\}\)\.eq\("branch_id",scope\.branchId\):fetchAllRows\(/,
  "Create-only mode must count orders without downloading the full production history");
assert.match(production, /nextDocumentNumber\("MO"\)/,
  "The new order number must use the branch-scoped short number sequence");
console.log("Dashboard production shortcut routing: PASS");
