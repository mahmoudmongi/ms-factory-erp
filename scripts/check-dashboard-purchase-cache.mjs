import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dashboard=readFileSync("src/modules/dashboard/DashboardPage.tsx","utf8");
const purchases=readFileSync("src/modules/trading/PurchaseInvoicePage.tsx","utf8");
assert.ok(dashboard.includes('import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";'),"Dashboard must use the shared scoped query cache.");
assert.ok(dashboard.includes('const dashboardKey=`erp-dashboard:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;'),"Dashboard cache keys must be isolated by user, organization and branch.");
assert.ok(dashboard.includes("ttlMs:120_000"),"Dashboard operational data must use a 120s freshness window (realtime invalidation forces load(true) on any change, so a 15s TTL only caused refetch storms on navigation).");
assert.ok(dashboard.includes('invalidateQueryCache("erp-dashboard:"); if(!isActive)return;'),"Realtime updates must invalidate hidden dashboard data without background loading.");
assert.ok(dashboard.includes("Math.max(0,8000-"),"Visible dashboard realtime reloads must be coalesced (8s cooldown) so a burst of changes cannot keep the spinner running.");
assert.ok(dashboard.includes('useEffect(()=>{void load();},[language,dateRange.from,dateRange.to,view]);'),"Dashboard must not reload solely because its preserved workspace becomes visible.");
assert.ok(dashboard.includes('rpc("dashboard_inventory_summary"')&&dashboard.includes('dashboardKey+"inventory-summary",force'),"Inventory totals, low stock and warehouse values must come from the cached server summary, not a raw inventory_valuation download.");
assert.ok(!dashboard.includes('<RefreshCw'),"Dashboard must not offer a manual refresh button; realtime invalidation and date-range changes reload data.");
assert.ok(purchases.includes('const operationalKey=`erp-purchase-operational:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;'),"Purchase operational cache keys must be scoped.");
assert.ok(purchases.includes('ttlMs=15_000') && purchases.includes('operationalKey+"register:"+filterKey'),"Purchase invoice register and operational queries must use a short-lived cache.");
assert.ok(purchases.includes('invalidateQueryCache("erp-purchase-operational:"); if(isActive)void load(true);'),"Realtime updates must invalidate hidden purchase data without background loading.");
assert.ok(purchases.includes('useEffect(()=>{const timer=window.setTimeout(()=>void load(),250);')&&!purchases.includes('[isActive,language,invoicePage'),"Purchase invoice queries must not reload solely because the preserved workspace becomes visible.");
assert.ok(purchases.includes('invalidateQueryCache("erp-reference:");invalidateQueryCache("erp-purchase-operational:");'),"Creating an item must invalidate affected reference and operational caches.");
assert.ok(purchases.includes('await load(true);'),"Purchase mutations must force-refresh operational data after saving/posting.");
const trading=readFileSync("src/modules/trading/TradingPage.tsx","utf8");
assert.ok(trading.includes('ordersLoadedKeyRef') && trading.includes('if(view!=="orders")return;') && trading.includes('isActive={isActive}'),"Trading page must load orders data only when the orders tab opens (never on mount for the default invoices view) and must not reload solely because its preserved workspace becomes visible; child realtime refresh remains visibility-aware.");
assert.ok(trading.includes('kind==="purchases"&&purchaseView!=="invoices"') && trading.includes('invalidateQueryCache("erp-purchase-operational:")'),"Purchase cache must be invalidated even when the invoice tab is unmounted.");
for (const rpc of ["dashboard_finance_summary","dashboard_invoice_outstanding","dashboard_journal_account_totals","dashboard_cash_monthly","dashboard_production_summary","dashboard_stock_movement_summary","dashboard_inventory_summary","dashboard_party_kind_counts"]) {
  assert.ok(dashboard.includes(`rpc("${rpc}"`),`Dashboard cards must aggregate through the ${rpc} server function instead of downloading raw lines.`);
}
assert.ok(!dashboard.includes('from("inventory_valuation")')&&!dashboard.includes('from("parties").select("party_kind")'),"Dashboard must not download raw inventory valuation or party rows just to aggregate them in the browser.");
assert.ok(!dashboard.includes('.in("journal_id",journalIds)')&&!dashboard.includes('.in("journal_id",histIds)'),"Dashboard must not send every journal id in a single request URI (live HTTP 500 at 417 ids).");
const drilldown=readFileSync("src/modules/dashboard/dashboardDrilldown.ts","utf8");
assert.ok(drilldown.includes("allInChunks"),"Dashboard drilldowns must fetch journal/invoice lines through the chunked loader.");
assert.ok(drilldown.includes('rpcAll(dbc, "dashboard_journal_account_totals"')&&drilldown.includes('rpcAll(dbc, "dashboard_invoice_outstanding"'),"Heavy drilldowns must use the server aggregate functions instead of downloading journal/document lines.");
assert.ok(!drilldown.includes('.in("journal_id", jids)')&&!drilldown.includes('.in("journal_id", ids)'),"Drilldowns must not send every journal id in a single request URI.");
assert.ok(!drilldown.includes('.in("id", partyIds)')&&!drilldown.includes('.in("id", ids)'),"Drilldown party-name lookups must go through the 40-id chunked loader instead of one unbounded request URI.");
assert.ok(dashboard.includes("treasuryPromise=Promise.all")&&dashboard.includes("returnsPromise=Promise.all")&&dashboard.includes('productionSummaryPromise=view==="analytics"'),"Dashboard first-phase independent loads (returns, treasury, production summary) must start early and overlap the finance chain instead of queuing behind it.");
assert.ok(dashboard.includes("(async()=>{try{")&&dashboard.includes("})()]);"),"Heavy dashboard snapshots (AR/AP, profit/cash, inventory, analytics movements, low-stock) must load concurrently after first paint, not sequentially.");
assert.ok(dashboard.includes(":drilldown:${drillKey}:"),"Drilldown results must reuse the scoped 120s dashboard cache so reopening a card's details does not re-run the full aggregation.");
assert.ok(!drilldown.includes('returnIds.join(",")'),"Drilldown return allocations must be fetched in 40-id chunks, not joined into a single request URI.");
console.log("Dashboard and purchasing cache contracts passed: scoped keys, short TTL, forced refresh, realtime invalidation, mutation invalidation, chunked .in() URI guard, concurrent snapshots and cached drilldowns.");
