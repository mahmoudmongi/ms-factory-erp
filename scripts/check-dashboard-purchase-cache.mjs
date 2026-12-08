import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dashboard=readFileSync("src/modules/dashboard/DashboardPage.tsx","utf8");
const purchases=readFileSync("src/modules/trading/PurchaseInvoicePage.tsx","utf8");
assert.ok(dashboard.includes('import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";'),"Dashboard must use the shared scoped query cache.");
assert.ok(dashboard.includes('const dashboardKey=`erp-dashboard:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;'),"Dashboard cache keys must be isolated by user, organization and branch.");
assert.ok(dashboard.includes("ttlMs:15_000"),"Dashboard operational data must use a short freshness window.");
assert.ok(dashboard.includes('invalidateQueryCache("erp-dashboard:"); void load(true);'),"Realtime updates must invalidate dashboard data before reloading.");
assert.ok(dashboard.includes('dashboardKey+"inventory-valuation",force'),"Inventory valuation must also be cached rather than fetched on every dashboard load.");
assert.ok(dashboard.includes('onClick={()=>void load(true)}'),"Manual dashboard refresh must bypass cached data.");
assert.ok(purchases.includes('const operationalKey=`erp-purchase-operational:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;'),"Purchase operational cache keys must be scoped.");
assert.ok(purchases.includes('ttlMs=15_000') && purchases.includes('operationalKey+"register:"+filterKey'),"Purchase invoice register and operational queries must use a short-lived cache.");
assert.ok(purchases.includes('invalidateQueryCache("erp-purchase-operational:"); void load(true);'),"Realtime updates must invalidate purchase operational data.");
assert.ok(purchases.includes('invalidateQueryCache("erp-reference:");invalidateQueryCache("erp-purchase-operational:");'),"Creating an item must invalidate affected reference and operational caches.");
assert.ok(purchases.includes('await load(true);'),"Purchase mutations must force-refresh operational data after saving/posting.");
console.log("Dashboard and purchasing cache contracts passed: scoped keys, short TTL, forced refresh, realtime invalidation and mutation invalidation.");
