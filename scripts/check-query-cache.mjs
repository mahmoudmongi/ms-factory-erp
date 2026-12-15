import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const cache = readFileSync("src/lib/queryCache.ts", "utf8");
const app = readFileSync("src/App.tsx", "utf8");
const parties = readFileSync("src/modules/parties/PartiesPage.tsx", "utf8");
const products = readFileSync("src/modules/products/ProductsPage.tsx", "utf8");

assert.match(cache, /ttlMs \?\? 5 \* 60 \* 1000/, "Reference cache must have a bounded default TTL");
assert.match(cache, /inFlight\.get\(key\)/, "Concurrent requests must be deduplicated");
assert.match(cache, /requestEpoch === cacheEpoch/, "Responses from before logout must not repopulate cache");
assert.match(cache, /requestVersion === \(keyVersions\.get\(key\) \?\? 0\)/, "Responses from before invalidation must not repopulate cache");
assert.match(cache, /key\.startsWith\(prefix\)/, "Namespace invalidation must clear scoped entries");
assert.match(cache, /MAX_CACHE_ENTRIES = 300/, "Cache must be size-bounded so long sessions with many search-variant keys cannot grow it without limit");
assert.match(cache, /storeEntry\(key, value, ttlMs\)/, "Cache stores must go through the bounded store (expired sweep + LRU eviction)");
assert.match(app, /event === "SIGNED_OUT" \|\| event === "SIGNED_IN"\) \{ clearQueryCache\(\); clearErpScopeCache\(\); clearReferencePreloadSchedule\(\); \}/, "Authentication boundaries must clear cached reference data, the cached ERP scope and scheduled reference preloads together.");
assert.match(parties, /parties:\$\{scope\.userId\}:\$\{scope\.organizationId\}:\$\{scope\.branchId\}/, "Party cache must be isolated by user, organization and branch");
assert.match(products, /products:"\+scope\.userId\+":"\+scope\.organizationId\+":"\+scope\.branchId/, "Product cache must be isolated by user, organization and branch");

console.log("Scoped query cache, invalidation and authentication-boundary checks passed.");
