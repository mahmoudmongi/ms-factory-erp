import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

// Mobile pull-to-refresh on the dashboard: dragging down at scroll-top
// reloads the whole application; guarded to the visible dashboard only.
const dashboard = readFileSync("src/modules/dashboard/DashboardPage.tsx", "utf8");

assert.match(dashboard, /onTouchStart:\(e:React\.TouchEvent\)=>\{if\(!isActive\|\|window\.scrollY>0\)/, "Pull-to-refresh must only arm on the visible dashboard at scroll top");
assert.match(dashboard, /delta>110&&!pullFiredRef\.current\)\{pullFiredRef\.current=true;window\.location\.reload\(\);/, "Pulling past the threshold must reload the whole app exactly once");
assert.match(dashboard, /pull-refresh-indicator/, "Pull gesture must show the shared pull indicator");
assert.match(dashboard, /<section \{\.\.\.pullHandlers\}>/, "Dashboard root must carry the pull handlers");

console.log("Dashboard pull-to-refresh contracts passed.");
