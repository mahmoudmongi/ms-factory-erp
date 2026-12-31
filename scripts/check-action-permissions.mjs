import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = (path) => readFileSync(path, "utf8");

// Every `canWrite&&<button ...>` must still render (via disabled) rather than disappear.
function buttonTagsGuardedByCanWrite(source) {
  const tags = [];
  let at = source.indexOf("canWrite&&<button");
  while (at >= 0) {
    let i = source.indexOf("<button", at);
    let depth = 0;
    for (; i < source.length; i += 1) {
      const ch = source[i];
      if (ch === "{") depth += 1;
      else if (ch === "}") depth -= 1;
      else if (ch === ">" && depth === 0) break;
    }
    tags.push(source.slice(at, i + 1));
    at = source.indexOf("canWrite&&<button", i + 1);
  }
  return tags;
}


const helper = read("src/lib/actionPermissions.ts");
assert.ok(helper.includes('rpc("get_my_permission_levels"'), "the client must read levels from get_my_permission_levels");
assert.ok(helper.includes("action-permissions:${userId}:${organizationId}:${branchId}"), "the level cache key must carry the full scope");
assert.ok(helper.includes(': "write"'), "levels must default to write while loading so a screen never blanks out");

const pages = {
  "src/modules/trading/TradingPage.tsx": ["sales.create", "sales.approve", "purchases.create", "purchases.approve"],
  "src/modules/treasury/TreasuryPage.tsx": ["treasury.manage"],
  "src/modules/warehouses/WarehousesPage.tsx": ["warehouses.manage"],
  "src/modules/inventory/InventoryPage.tsx": ["inventory.move", "inventory.adjust"],
  "src/modules/hr/HRPage.tsx": ["hr.manage", "hr.payroll.post"],
  "src/modules/accounting/AccountingPage.tsx": ["accounting.journal.create", "accounting.journal.post"],
  "src/modules/reports/ReportsPage.tsx": ["reports.export"],
  "src/modules/production/InternalProductionPage.tsx": ["production.manage"],
  "src/modules/production/SubcontractingPage.tsx": ["subcontracting.manage"],
  "src/modules/production/ProductionStagesPage.tsx": ["production.manage", "subcontracting.manage"]
};
for (const [path, codes] of Object.entries(pages)) {
  const source = read(path);
  assert.ok(source.includes('useActionPermissions'), `${path} must resolve action levels`);
  for (const code of codes) assert.ok(source.includes(`"${code}"`), `${path} must gate on ${code}`);
  for (const tag of buttonTagsGuardedByCanWrite(source)) {
    assert.ok(tag.includes(" disabled="), `${path} hides a write button instead of fading it: ${tag.slice(0, 80)}`);
  }
  assert.ok(/disabled=\{[^}]*(Locked|!canWrite|!perms)/.test(source), `${path} must disable (not hide) a locked action`);
}

const css = read("src/ux-polish.css");
assert.match(css, /button:disabled \{[^}]*opacity: \.6\d?;[^}]*cursor: not-allowed;[^}]*pointer-events: none;/, "disabled buttons must ignore stray taps and stay readable");
assert.ok(css.includes("min-height: 44px"), "phone action buttons must be at least 44px tall");
assert.ok(css.includes("touch-action: manipulation"), "phone taps must not trigger double-tap zoom");

const exportMigration = read("supabase/migrations/20261226140000_reports_export_permission.sql");
assert.ok(exportMigration.includes("'reports.export'"), "reports.export must exist as its own permission");
assert.ok(exportMigration.includes("where view_permission.code = 'reports.view'"), "roles that can read reports keep exporting");
assert.ok(read("src/modules/reports/ReportsPage.tsx").includes("disabled={exportLocked}"), "export and print must fade instead of vanish");

const touch = read("src/lib/touchConfirm.ts");
assert.ok(touch.includes("(max-width: 760px)"), "the touch confirmation must target the phone breakpoint");
for (const path of ["src/modules/hr/HRPage.tsx", "src/modules/treasury/TreasuryPage.tsx", "src/modules/accounting/AccountingPage.tsx"]) {
  assert.ok(read(path).includes("confirmOnTouch("), `${path} must confirm an irreversible posting on a phone`);
}

console.log("Action permission UI contracts passed: one resolver, faded buttons, 44px phone targets, posting confirmation.");
