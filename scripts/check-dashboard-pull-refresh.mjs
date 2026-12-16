import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

// Mobile pull-to-refresh on the dashboard: dragging down at scroll-top
// reloads the whole application; guarded to the visible dashboard only.
const dashboard = readFileSync("src/modules/dashboard/DashboardPage.tsx", "utf8");

assert.match(dashboard, /const pullAtTop=\(scroller:HTMLElement\|null\)=>scroller\?scroller\.scrollTop<=0:window\.scrollY<=0/, "Pull-to-refresh must test the real .content scroller, not only window.scrollY");
assert.match(dashboard, /e\.currentTarget\.closest\("\.content"\)/, "Pull-to-refresh must resolve the dashboard scroll container");
assert.match(dashboard, /onTouchStart:\(e:React\.TouchEvent\)=>\{const scroller=e\.currentTarget\.closest\("\.content"\).*if\(!isActive\|\|!pullAtTop\(scroller\)\|\|e\.touches\.length!==1\)/, "Pull-to-refresh must only arm on the visible dashboard at the real scroll top with one finger");
assert.match(dashboard, /delta>=170/, "Pull-to-refresh must require a deliberate drag, not a short accidental swipe");
assert.match(dashboard, /onTouchEnd:\(\)=>\{const shouldReload=pullReadyRef\.current&&Date\.now\(\)-pullStartedAtRef\.current>=250&&!pullFiredRef\.current/, "Reload must happen on release after the threshold and a minimum hold");
assert.ok(!/onTouchMove:[^\n]*window\.location\.reload/.test(dashboard), "Pulling must not reload before the finger is released");
assert.match(dashboard, /pull-refresh-indicator/, "Pull gesture must show the shared pull indicator");
assert.match(dashboard, /<section \{\.\.\.pullHandlers\}>/, "Dashboard root must carry the pull handlers");

console.log("Dashboard pull-to-refresh contracts passed.");
