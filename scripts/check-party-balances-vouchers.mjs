import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");
const packageJson = JSON.parse(read("package.json"));

const balances = read("src/lib/partyBalances.ts");
const money = read("src/lib/money.ts");
const invoiceDocument = read("src/lib/invoiceDocument.ts");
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
const journalPartyMigration = read("supabase/migrations/20261212170000_journal_line_party_attribution.sql");
const journalExportMigration = read("supabase/migrations/20261212171000_journal_line_party_from_manager_export.sql");

// Unified party balances: posted documents + posted cash documents in the
// base currency, with the statement sign convention (debit +, credit -).
assert.match(balances, /export async function fetchPartyBalancesMap/, "Shared party-balance loader must exist");
assert.match(balances, /export function usePartyBalances/, "Selector hook must exist for party pickers");
assert.match(balances, /partyMovementSign/, "Movement sign mapping must be shared");
assert.match(balances, /rpc\("party_balances"/, "Party balances must prefer the server aggregate function");
assert.match(balances, /42883[\s\S]*PGRST202/, "Party balances must fall back to the client aggregation only when the RPC migration is not applied yet");
assert.match(balances, /from\("documents"\)/, "Balances must include posted documents");
assert.match(balances, /from\("cash_documents"\)/, "Balances must include posted cash documents");
assert.match(balances, /\.eq\("status", "posted"\)/, "Only posted movements may affect balances");
assert.match(balances, /\.eq\("organization_id", scope\.organizationId\)/, "Party balances must aggregate posted movements across the organization (same ledger principle as item balances)");
assert.doesNotMatch(balances, /\.eq\("branch_id", scope\.branchId\)/, "Party balances must not be limited to the current branch");
assert.match(balances, /case "sales_return":[\s\S]*?return -1;/, "A sales return must always credit the customer (1200), whatever the party kind");
assert.match(money, /partyDisplayBalance/, "Party balances must render signed by party nature (supplier/subcontractor flipped)");
assert.doesNotMatch(money, /لنا|علينا/, "Money formatting must not use receivable/payable side wording for parties");
assert.doesNotMatch(invoiceDocument, /لنا|علينا/, "Printed statements must not use receivable/payable side wording for parties");

// Manual journals attributed per line (Manager.io style): posted journal
// lines on 1200/2100 carrying journal_lines.party_id count in the balance
// with their raw debit-positive sign; journals linked to a source document
// are excluded so nothing double counts; the statement shows them too.
assert.match(journalPartyMigration, /add column if not exists party_id/, "Journal lines must carry an optional party attribution column");
assert.match(journalPartyMigration, /قيد مصاحب لفاتورة \(بيع\|شراء\) رقم/, "Companion import journals must be attributed to their invoice party by number");
assert.match(journalPartyMigration, /Reversal of/, "Companion reversals must inherit the original line attribution");
assert.match(journalPartyMigration, /MGR-C69396F7938E/, "Named Khoulio settlement journals must be attributed to Khoulio");
assert.match(journalPartyMigration, /not exists \(select 1 from public\.sales_invoices/, "Attribution backfill must never touch journals linked to source documents");
assert.match(balances, /from\("journal_lines"\)\.select\("journal_id,party_id,debit,credit"\)/, "Balances must read attributed journal lines on the control accounts");
assert.match(balances, /\.in\("account_code", \["1200", "2100"\]\)/, "Only 1200/2100 journal lines may enter party balances");
assert.match(balances, /linkedJournals\.has\(line\.journal_id\)/, "Journals already represented by a source document must be excluded from balances");
assert.match(balances, /"journal_lines"/, "Party balances must refresh live when attributed journal lines change");
assert.match(parties, /قيد يومية/, "Party statement must label manual journal movements");
assert.match(parties, /\.eq\("party_id",party\.id\)\.in\("account_code",\["1200","2100"\]\)/, "Party statement must load the party's attributed journal lines");
assert.match(parties, /m\.type==="journal"/, "Party statement source viewer must open attributed journals");
assert.match(journalExportMigration, /jp_party_stage/, "Manager-export attribution must stage the exported manual-journal lines");
assert.match(journalExportMigration, /file_n = 1 and db_n = 1/, "Export attribution must apply only on unique date/account/amount keys");
assert.match(journalExportMigration, /مصنع MS Factory/, "Export attribution must cover the factory party named in the export");
assert.match(journalExportMigration, /MGR-JRN-097/, "Date-shifted journal must be covered by the journal-number keyed fix");

// Parties register: balance column, highest-first default sort (positive,
// then zero, then negative), and balance in the Excel export.
assert.match(parties, /fetchPartyBalancesMap/, "Parties page must load shared balances");
assert.match(parties, /useState<[^>]+>\("balance"\)/, "Parties default sort must be balance");
assert.match(parties, /sortDirection.*useState<"asc"\|"desc">\("desc"\)/, "Parties default direction must be descending");
assert.match(parties, /sortHeader\(t\.balance,"balance"\)/, "Parties table must expose a sortable balance column");
assert.match(parties, /partyBalances\.get\(p\.id\)\|\|0/, "Parties rows/export must render the computed balance");
// The old combined "الموردون / مصانع التشغيل" card showed "2 / 13" without
// saying which number belonged to which role; each count now has its own
// labeled card (4 cards, a clean 2x2 grid on phones).
assert.match(parties, /<span>\{t\.suppliers\}<\/span><strong>\{count\("supplier"\)\}<\/strong>/, "Suppliers count must sit in its own labeled summary card");
assert.match(parties, /<span>\{t\.subcontractors\}<\/span><strong>\{count\("subcontractor"\)\}<\/strong>/, "Subcontractors count must sit in its own labeled summary card");
assert.doesNotMatch(parties, /\{t\.suppliers\} \/ \{t\.subcontractors\}/, "No combined slash-separated counts in the parties summary");

// Voucher invoice picker: posted returns reduce the collectible/payable
// remainder (same netting as invoice_settlement_status), and cash refunds
// already paid against a return add back — otherwise returned amounts
// showed as still outstanding and could be collected/paid twice.
assert.match(treasury, /from\("sales_returns"\)\.select\("id,sales_invoice_document_id,total_amount"\)/, "Voucher picker must load posted sales returns per invoice");
assert.match(treasury, /from\("purchase_returns"\)\.select\("id,purchase_invoice_document_id,total_amount"\)/, "Voucher picker must load posted purchase returns per invoice");
assert.match(treasury, /cash_document_return_allocations/, "Voucher picker must load cash refunds paid against returns");
assert.match(treasury, /rpc\("invoice_settlement_for_branch"/, "Voucher picker universe must come from the branch-scoped settlement RPC (open invoices only)");
assert.match(treasury, /Number\(x\.invoice_total\|\|0\)-\(returnedByInvoice\.get\(x\.invoice_document_id\)\|\|0\)\+\(refundedByInvoice\.get\(x\.invoice_document_id\)\|\|0\)/, "Voucher picker totals must be net of posted returns (refunds added back)");
assert.match(treasury, /const partyPromise=cachedRows<Party>/, "Treasury party lookup must start independently from invoice settlement enrichment");
assert.match(treasury, /setParties\(\(partyResult\.data\|\|\[\]\) as Party\[\]\)/, "Party options must be published immediately after the party query resolves");
assert.match(treasury, /void matchingWork\.catch/, "Invoice/return enrichment must continue in the background without blocking the voucher picker");
assert.match(treasury, /matchingRequest!==voucherMatchRequestRef\.current/, "Late invoice enrichment must not overwrite a newer scope/filter load");
assert.match(treasury, /if\(Date\.now\(\)-partyRefreshAtRef\.current>60_000\)void refreshVoucherParties\(\)/, "Party freshness refresh must be throttled to once per minute, including when the current list is empty so newly created parties can appear");
assert.match(treasury, /partyRefreshAtRef\.current=Date\.now\(\)/, "Successful party loads must reset the freshness throttle");
assert.doesNotMatch(treasury, /function openVoucher\(v:"receipt"\|"payment"\)\{\s*void refreshVoucherParties/, "Opening a voucher must not block on or unconditionally trigger a forced party refetch");

assert.doesNotMatch(treasury, /from\("document_lines"\)\.select\("document_id,line_total"\)\.in\("document_id",chunk\),invoiceIds/, "Voucher picker must not download every invoice line to compute totals");

// Pickers show the party balance next to the name without changing matching.
assert.match(searchSelect, /meta\?: string/, "SearchSelect must support an optional meta label");
assert.match(searchSelect, /search-select-meta/, "SearchSelect must render the meta label");
assert.match(css, /\.search-select-meta/, "Meta label must be styled");
for (const [name, source] of [["treasury", treasury], ["sales", sales], ["purchase", purchase], ["trading", trading]]) {
  assert.match(source, /usePartyBalances\(isActive\)/, `${name} party pickers must load balances visibility-aware (hidden pages defer realtime refetch to activation)`);
  assert.match(source, /partyBalanceLabel\(partyBalances\.get\(p\.id\),baseCurrency,ar,p\.party_kind\)/, `${name} party pickers must show the balance beside the party name, signed by party nature`);
}

// Vouchers live on their own page; the treasury home no longer hosts the
// vouchers tab or the opening-balance form (it moved to the chart of accounts).
assert.match(app, /"vouchers"/, "App navigation must expose the standalone vouchers page");
assert.match(treasury, /vouchersOnly/, "Treasury page must support vouchers-only mode");
assert.match(treasury, /initialVoucherSide/, "Vouchers page must open on the requested side");
assert.doesNotMatch(treasury, /id:"vouchers"|id: "vouchers"/, "Treasury home must not host the vouchers tab");
assert.match(accounting, /post_treasury_opening_balance/, "Opening balance must be posted from the chart of accounts");
assert.match(accounting, /treasury_opening_balances/, "Chart of accounts must know which accounts already have an opening balance");
// Journal lines for the whole ledger must be fetched in small id chunks:
// one giant journal_id IN list overflows PostgREST/Warp request headers
// (PGRSTX00 "Request headers too large") once the journal count grows.
assert.match(accounting, /fetchRowsInChunks<JournalLine>\(\(chunk\)=>supabase!\.from\("journal_lines"\)/, "Accounting journal lines must be fetched through the shared 40-id chunked loader");
assert.doesNotMatch(accounting, /\.in\("journal_id",ids\)/, "Accounting must not send every journal id in a single request");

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
const reports = read("src/modules/reports/ReportsPage.tsx");
const settingsPage = read("src/modules/settings/SettingsPage.tsx");

assert.match(internalProd, /useState<"created"\|"number"[^>]*>\("number"\)/, "Internal production must default to order number");
assert.match(internalProd, /\[sortDirection,setSortDirection\]=useState<"asc"\|"desc">\("desc"\)/, "Internal production default sort direction must be descending");
assert.match(subcontract, /useState<"created"\|"number"[^>]*>\("number"\)/, "Subcontracting must default to order number");
assert.match(subcontract, /\[sortDirection,setSortDirection\]=useState<"asc"\|"desc">\("desc"\)/, "Subcontracting default sort direction must be descending");
assert.match(stages, /\[sortDirection,setSortDirection\]=useState<"asc"\|"desc">\("desc"\)/, "External stages default sort direction must be descending");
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
assert.match(drilldown, /dashboard_journal_account_totals[\s\S]*p_from_date: ctx\.from/, "Journal drilldowns must respect the selected period through the server totals function");
assert.match(dashboard, /from:dateRange\.from/, "Dashboard must pass the period into drilldowns");
assert.match(dashboard, /fetchPartyBalancesMap/, "Dashboard outstanding totals must use the shared party ledger");
assert.match(dashboard, /ledgerReceivables/, "Dashboard receivables/payables must come from signed party-ledger positives/negatives, including on-account vouchers");
assert.match(balances, /asOf\?\.lte|asOf \? .*\.lte\("document_date", asOf\)/, "Party ledger must support an inclusive as-of cutoff for historical snapshots");
assert.match(reports, /fetchPartyBalancesMap/, "Reports party summary must use the shared party ledger");
assert.match(reports, /ledgerBalances/, "Reports party totals must come from ledger balances (invoices - vouchers - returns), not capped per-invoice remainders");
assert.match(dashboard, /sales_returns/, "Finance totals must be net of posted sales returns");
assert.match(dashboard, /purchase_returns/, "Finance totals must be net of posted purchase returns");
const indicators=readFileSync("src/lib/financialIndicators.ts","utf8");
assert.ok(dashboard.includes("indicators.journalTotals(dateRange,periodKey)") && indicators.includes("p_from_date: range.from") && indicators.includes('load("dashboard_journal_account_totals", dates(range)'), "Profit/cash snapshot must use the selected period through the server totals service");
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
