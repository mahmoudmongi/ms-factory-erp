import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync("src/App.tsx", "utf8");
const preload = readFileSync("src/lib/referencePreload.ts", "utf8");
const parties = readFileSync("src/modules/parties/PartiesPage.tsx", "utf8");
const warehouses = readFileSync("src/modules/warehouses/WarehousesPage.tsx", "utf8");
const migration = readFileSync("supabase/migrations/20261213153000_erp_light_bootstrap.sql", "utf8");

// --- Boot phases + timing log (recommendation 4) -----------------------------
assert.match(app, /bootPhase/, "App must track named boot phases for the splash.");
assert.match(app, /markBootPhase\("session-ready"\)/, "Boot log must record the session-ready mark.");
assert.match(app, /markBootPhase\("permissions-ready"\)/, "Boot log must record the permissions-ready mark.");
assert.match(app, /\[boot\]/, "Boot timings must be logged with the [boot] prefix.");
assert.match(app, /setBootPhase\("modules"\)/, "Splash phase must advance to module-access checking.");

// --- Idle reference preload wiring (recommendations 1 + 3) -------------------
assert.match(app, /scheduleReferencePreload\(\{userId:session\.user\.id/, "Post-login idle reference preload must be scheduled with the entered scope.");
assert.match(preload, /requestIdleCallback/, "Reference preload must run at idle, never blocking first paint.");
assert.match(preload, /saveData/, "Reference preload must respect Save-Data mode.");
assert.match(preload, /\["slow-2g", "2g", "3g"\]/, "Reference preload must skip slow 2G/3G connections.");
assert.match(preload, /clearReferencePreloadSchedule/, "Preload dedupe state must be clearable on sign-out.");
assert.match(app, /clearReferencePreloadSchedule\(\)/, "Sign-out must clear scheduled preloads with the query cache.");
for (const handler of ["onMouseEnter", "onFocus"]) {
  assert.ok(app.includes(handler + "={()=>preloadForNavigation(key)}"), `Navigation intent (${handler}) must trigger the reference/chunk preload.`);
}
// Intent warming downloads JS chunks only: no hidden workspace mounting.
assert.doesNotMatch(app, /setWarmPageKeys\(current=>current\.includes\(key\)\?\[/, "Intent warming must not mount hidden workspaces.");
assert.match(preload, /import\("\.\.\/modules\/trading\/TradingPage"\)/, "Intent warming must prefetch the trading chunk by import.");

for (const forbidden of [".from(\"journals\")", ".from(\"journal_lines\")", ".from(\"stock_movements\")", ".from(\"documents\")"]) {
  assert.ok(!preload.includes(forbidden), `Reference preload must never download history table ${forbidden}.`);
}
assert.match(preload, /erp-reference:\$\{scope\.userId\}:\$\{scope\.organizationId\}:\$\{scope\.branchId\}:/, "Preload cache keys must stay scoped to user/org/branch.");

// --- Light bootstrap RPC (recommendation 2) ----------------------------------
assert.match(preload, /rpc\("erp_light_bootstrap"/, "Invoice references should be requested through the light bootstrap RPC first.");
assert.match(preload, /withTimeout\(db\.rpc\("erp_light_bootstrap"/, "Light bootstrap call must be time-capped with fallback to individual queries.");
assert.match(migration, /create or replace function public\.erp_light_bootstrap\(p_branch_id uuid\)/, "Migration must define public.erp_light_bootstrap.");
assert.match(migration, /security definer/i, "Light bootstrap impl must be SECURITY DEFINER like get_my_module_access_impl.");
assert.match(migration, /user_branch_access/, "Light bootstrap must revalidate the branch grant.");
assert.match(migration, /grant execute on function public\.erp_light_bootstrap\(uuid\) to authenticated/, "Light bootstrap must be granted to authenticated only.");
for (const forbidden of ["public.journals", "public.journal_lines", "public.stock_movements", "public.documents"]) {
  assert.ok(!migration.includes(forbidden), `Light bootstrap must not read history table ${forbidden}.`);
}

// --- Trimmed catalog selects stay identical between pages and preload --------
const PARTY_COLS = "id,party_code,name_ar,name_en,party_kind,phone,phones,email,tax_number,address,credit_limit,payment_terms_days,is_active,created_at,anonymized_at";
const WAREHOUSE_COLS = "id,code,name_ar,name_en,warehouse_type,location,is_active";
assert.ok(parties.includes(`.select("${PARTY_COLS}")`), "Parties register must fetch only the columns it uses.");
assert.ok(preload.includes(`"${PARTY_COLS}"`), "Preload parties shape must match PartiesPage exactly.");
assert.ok(warehouses.includes(`.select("${WAREHOUSE_COLS}")`), "Warehouses register must fetch only the columns it uses.");
assert.ok(preload.includes(`"${WAREHOUSE_COLS}"`), "Preload warehouses shape must match WarehousesPage exactly.");

console.log("Reference-preload contracts passed: named boot phases with timing log, idle/intent reference warming (Save-Data + slow-network gated, no history, no hidden mounting), capped light-bootstrap RPC with fallback, and page/preload catalog column parity.");
