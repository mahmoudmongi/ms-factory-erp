import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");
const packageJson = JSON.parse(read("package.json"));

const balances = read("src/lib/partyBalances.ts");
const parties = read("src/modules/parties/PartiesPage.tsx");
const searchSelect = read("src/components/SearchSelect.tsx");
const css = read("src/ux-polish.css");
const treasury = read("src/modules/treasury/TreasuryPage.tsx");
const app = read("src/App.tsx");
const accounting = read("src/modules/accounting/AccountingPage.tsx");
const sales = read("src/modules/trading/SalesInvoicePage.tsx");
const purchase = read("src/modules/trading/PurchaseInvoicePage.tsx");
const trading = read("src/modules/trading/TradingPage.tsx");
const mpoMigration = read("supabase/migrations/20261212100000_fix_m_po_26_status.sql");
const warehousesMigration = read("supabase/migrations/20261212090000_default_warehouses_and_wallet_merge.sql");
const walletNameMigration = read("supabase/migrations/20261212110000_wallet_bank_alias_display_name.sql");

// Unified party balances: posted documents + posted cash documents in the
// base currency, with the statement sign convention (debit +, credit -).
assert.match(balances, /export async function fetchPartyBalancesMap/, "Shared party-balance loader must exist");
assert.match(balances, /export function usePartyBalances/, "Selector hook must exist for party pickers");
assert.match(balances, /partyMovementSign/, "Movement sign mapping must be shared");
assert.match(balances, /from\("documents"\)/, "Balances must include posted documents");
assert.match(balances, /from\("cash_documents"\)/, "Balances must include posted cash documents");
assert.match(balances, /\.eq\("status", "posted"\)/, "Only posted movements may affect balances");

// Parties register: balance column, highest-first default sort (positive,
// then zero, then negative), and balance in the Excel export.
assert.match(parties, /fetchPartyBalancesMap/, "Parties page must load shared balances");
assert.match(parties, /useState<[^>]+>\("balance"\)/, "Parties default sort must be balance");
assert.match(parties, /sortDirection.*useState<"asc"\|"desc">\("desc"\)/, "Parties default direction must be descending");
assert.match(parties, /sortHeader\(t\.balance,"balance"\)/, "Parties table must expose a sortable balance column");
assert.match(parties, /partyBalances\.get\(p\.id\)\|\|0/, "Parties rows/export must render the computed balance");

// Pickers show the party balance next to the name without changing matching.
assert.match(searchSelect, /meta\?: string/, "SearchSelect must support an optional meta label");
assert.match(searchSelect, /search-select-meta/, "SearchSelect must render the meta label");
assert.match(css, /\.search-select-meta/, "Meta label must be styled");
for (const [name, source] of [["treasury", treasury], ["sales", sales], ["purchase", purchase], ["trading", trading]]) {
  assert.match(source, /usePartyBalances\(\)/, `${name} party pickers must load balances`);
  assert.match(source, /partyBalanceLabel\(partyBalances\.get\(p\.id\),baseCurrency(?:,ar)?\)/, `${name} party pickers must show the balance beside the party name`);
}

// Vouchers live on their own page; the treasury home no longer hosts the
// vouchers tab or the opening-balance form (it moved to the chart of accounts).
assert.match(app, /"vouchers"/, "App navigation must expose the standalone vouchers page");
assert.match(treasury, /vouchersOnly/, "Treasury page must support vouchers-only mode");
assert.match(treasury, /initialVoucherSide/, "Vouchers page must open on the requested side");
assert.doesNotMatch(treasury, /id:"vouchers"|id: "vouchers"/, "Treasury home must not host the vouchers tab");
assert.match(accounting, /post_treasury_opening_balance/, "Opening balance must be posted from the chart of accounts");
assert.match(accounting, /treasury_opening_balances/, "Chart of accounts must know which accounts already have an opening balance");

// Data fixes shipped as guarded migrations.
assert.match(mpoMigration, /M-PO-26/, "M-PO-26 migration must target the imported order");
assert.match(mpoMigration, /not exists/i, "M-PO-26 fix must never regress an order that has receipts");
assert.match(warehousesMigration, /raw_materials/, "Warehouse migration must restore the raw-materials warehouse");
assert.match(warehousesMigration, /purchased_goods/, "Warehouse migration must restore the purchased-goods warehouse");
assert.match(warehousesMigration, /Wallet - Mahmoud/, "Wallet merge must keep the surviving wallet name");
assert.match(walletNameMigration, /sync_wallet_legacy_bank_account/, "Wallet alias sync must be fixed so display names survive");
assert.match(walletNameMigration, /account_name = coalesce\(nullif\(trim\(wa\.name_en\)/, "Existing wallet bank aliases must be renamed from the wallet name");

// Production/subcontract enhancements: newest-first defaults, row-click
// details, additional costs (incl. after receipt), finished-goods routing,
// imported subcontract materials completion, and product-name display.
const internalProd = read("src/modules/production/InternalProductionPage.tsx");
const subcontract = read("src/modules/production/SubcontractingPage.tsx");
const stages = read("src/modules/production/ProductionStagesPage.tsx");
const quality = read("src/modules/production/QualityPage.tsx");
const inventoryPage = read("src/modules/inventory/InventoryPage.tsx");
const hrPage = read("src/modules/hr/HRPage.tsx");
const fixedAssets = read("src/modules/accounting/FixedAssetsPage.tsx");
const manufacturingMigration = read("supabase/migrations/20261212120000_manufacturing_costs_after_receipt_and_material_completion.sql");
const costTypesMigration = read("supabase/migrations/20261212130000_widen_manufacturing_cost_types.sql");
const drilldown = read("src/modules/dashboard/dashboardDrilldown.ts");
const dashboard = read("src/modules/dashboard/DashboardPage.tsx");
const settingsPage = read("src/modules/settings/SettingsPage.tsx");

assert.match(internalProd, /useState<"created"/, "Internal production must default to newest-first by creation date");
assert.match(subcontract, /useState<"created"/, "Subcontracting must default to newest-first by creation date");
assert.match(inventoryPage, /setSortDirection\("desc"\)/, "Inventory date tabs must default newest-first");
assert.match(hrPage, /setSortDirection\("desc"\)/, "HR date tabs must default newest-first");
assert.match(fixedAssets, /order\("acquisition_date",\{ascending:false\}\)/, "Fixed assets must load newest acquisition first");
assert.match(internalProd, /setExpandedId/, "Production order rows must open details on click");
assert.match(subcontract, /setExpandedId/, "Subcontract job rows must open details on click");
assert.match(internalProd, /production_cost_entries/, "Internal production must load additional cost entries");
assert.match(subcontract, /subcontract_job_costs/, "Subcontracting must load additional cost entries");
assert.match(internalProd, /add_production_cost_after_receipt/, "Internal costs must stay addable after receipt via revaluation RPC");
assert.match(subcontract, /add_subcontract_job_cost_after_receipt/, "Subcontract costs must stay addable after receipt via revaluation RPC");
assert.match(internalProd, /value="freight"/, "Internal cost types must include freight");
assert.match(internalProd, /value="tips"/, "Internal cost types must include tips");
assert.match(subcontract, /value="freight"/, "Subcontract cost types must include freight");
assert.match(subcontract, /add_subcontract_job_materials/, "Imported subcontract jobs must accept materials after creation");
assert.match(subcontract, /complete_subcontract_job_without_materials/, "Jobs without materials must be completable");
assert.match(internalProd, /warehouse_type/, "Internal production must know finished-goods warehouses");
assert.match(subcontract, /defaultFinishedWarehouse/, "Subcontract receipts must default to the finished-goods warehouse");
assert.match(manufacturingMigration, /add_production_cost_after_receipt/, "Migration must add the after-receipt production cost RPC");
assert.match(manufacturingMigration, /add_subcontract_job_cost_after_receipt/, "Migration must add the after-receipt subcontract cost RPC");
assert.match(manufacturingMigration, /add_subcontract_job_materials/, "Migration must add materials to existing subcontract jobs");
assert.match(manufacturingMigration, /complete_subcontract_job_without_materials/, "Migration must complete jobs without materials");
assert.match(manufacturingMigration, /finished_goods/, "Migration must enforce finished-goods receipt warehouses");
assert.match(costTypesMigration, /production_cost_entries_cost_type_check/, "Cost-type migration must widen the production cost constraint");
assert.match(costTypesMigration, /subcontract_job_costs_cost_type_check/, "Cost-type migration must widen the subcontract cost constraint");
assert.match(costTypesMigration, /'freight'/, "Cost-type migration must allow freight");
assert.match(costTypesMigration, /'tips'/, "Cost-type migration must allow tips");
assert.match(costTypesMigration, /'packaging'/, "Cost-type migration must allow packaging");
assert.match(stages, /productLabel/, "External stages must show the product name of the parent order");
assert.match(quality, /productLabelFor/, "Quality source picker must show the product name of the job");
assert.doesNotMatch(quality, /const sourceName=\(_type:SourceType,id:string\)=>\{const code=/, "Quality source label must not be code-only");

// Analytics center: period-aware drilldowns, net-of-returns finance,
// split overdue alerts, low-stock/open-order alerts, new charts.
assert.match(drilldown, /from\?: string/, "Drilldown context must carry the selected period");
assert.match(drilldown, /key === "salesReturns"/, "Drilldown must expose posted sales returns");
assert.match(drilldown, /key === "purchaseReturns"/, "Drilldown must expose posted purchase returns");
assert.match(drilldown, /key === "expenses"/, "Drilldown must expose expenses by account");
assert.match(drilldown, /key === "lowStock"/, "Drilldown must expose low-stock items");
assert.match(drilldown, /key === "openOrders"/, "Drilldown must expose open manufacturing orders");
assert.match(drilldown, /key === "manufactured"/, "Drilldown must expose received production value");
assert.match(drilldown, /overduePurchases/, "Overdue drilldown must split purchases from sales");
assert.match(drilldown, /inPeriod\(row\.journal_date\)/, "Journal drilldowns must respect the selected period");
assert.match(dashboard, /from:dateRange\.from/, "Dashboard must pass the period into drilldowns");
assert.match(dashboard, /sales_returns/, "Finance totals must be net of posted sales returns");
assert.match(dashboard, /purchase_returns/, "Finance totals must be net of posted purchase returns");
assert.match(dashboard, /withDashboardDateRange\(supabase\.from\("journals"\)/, "Profit/cash snapshot must respect the selected period");
assert.match(dashboard, /overdueSales/, "Alerts must split overdue sales");
assert.match(dashboard, /lowStockCount/, "Alerts must include low-stock count");
assert.match(dashboard, /openOrdersCount/, "Alerts must include open orders count");
assert.match(dashboard, /key==="expenses"/, "Analytics must render the expense distribution chart");
assert.match(dashboard, /key==="purchasesByWarehouse"/, "Analytics must render purchases by warehouse");
assert.match(dashboard, /key==="topProductsQty"/, "Analytics must render best sellers by quantity");
assert.match(settingsPage, /purchasesByWarehouse/, "Settings must offer the purchases-by-warehouse chart");

assert.ok(packageJson.scripts["check:party-balances-vouchers"], "package.json must expose the new check");
assert.match(packageJson.scripts["check:all"], /check:party-balances-vouchers/, "check:all must run the new check");

console.log("Party balance, voucher separation, chart-of-accounts opening balance, and guarded data-fix checks passed.");
