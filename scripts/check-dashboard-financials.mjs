import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const dashboard = readFileSync("src/modules/dashboard/DashboardPage.tsx", "utf8");
const indicators = readFileSync("src/lib/financialIndicators.ts", "utf8");
const treasuryMigration = readFileSync("supabase/migrations/20261220111359_dashboard_finance_display.sql", "utf8");
const drilldown = readFileSync("src/modules/dashboard/dashboardDrilldown.ts", "utf8");
const settings = readFileSync("src/modules/settings/SettingsPage.tsx", "utf8");
const app = readFileSync("src/App.tsx", "utf8");

// No duplicated top cards for metrics that live in the financial sections.
for (const key of ["kCash", "kReceivable", "kPayable", "kNetProfit", "kStockValue", "kSaleReturns", "kPurReturns", "kCashIn", "kCashOut", "kIncome", "kExpensesVal", "kManufactured", "kLowStock", "kOpenProduction"]) {
  assert.ok(!dashboard.includes(`key:"${key}"`), `duplicate metric card ${key} must not reappear in the top cards`);
}
// Wallets are their own financial card backed by wallet_accounts, never folded into cash/bank.
assert.match(dashboard, /indicators\.treasuryDisplay\(\)/, "Dashboard must use the treasury display service");
assert.match(indicators, /dashboard_treasury_display/);
assert.match(treasuryMigration, /public\.wallet_accounts/);
assert.match(dashboard, /finHas\("wallets"\)/, "Wallets card must be toggleable via financial keys");
assert.match(dashboard, /treasurySnapshot\.wallets/, "Wallets card must render the wallets snapshot value");
assert.match(drilldown, /key === "wallets"/, "Wallets drilldown branch must exist");
assert.match(settings, /"wallets"/, "Settings financial keys must include wallets");
assert.match(settings, /wallets:\["المحافظ الإلكترونية","E-Wallets"\]/, "Wallets label must be canonical in settings");
// One unified financial heading; the old per-section headings are gone.
assert.equal((dashboard.match(/المؤشرات المالية/g) || []).length >= 1, true, "Unified financial indicators heading must exist");
assert.ok(!dashboard.includes("أرصدة الخزائن والبنوك"), "Legacy treasury section heading must be merged away");
assert.ok(!dashboard.includes("بطاقات اللوحة المالية"), "Legacy financial panel label must not remain in dashboard/settings strings (settings file checked below)");
assert.ok(!settings.includes("بطاقات اللوحة المالية"), "Settings must use the unified financial indicators label");
assert.match(app, /"wallets"/, "App default financial keys must include wallets");
console.log("Dashboard financial indicators contracts passed: no duplicated cards, wallets card, unified heading.");
