import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const source = readFileSync("src/modules/products/ProductsPage.tsx", "utf8");
const styles = readFileSync("src/ux-polish.css", "utf8");

assert.match(source, /client\.from\("products"\)\.select\("\*",\{count:"exact"\}\)\.order\("sku"\)\.order\("id"\)\.range\(0,productPageSize-1\)/, "Initial catalog load must fetch only the first deterministically ordered product page");
assert.doesNotMatch(source, /fetchAllRows<ProductRow>\(supabase\.from\("products"/, "Initial catalog load must not fetch every product row");
assert.match(source, /async function loadMoreProducts\(\)/, "Catalog must expose an explicit load-more action");
assert.match(source, /\.range\(from,to\)/, "Load-more must fetch the next server-side product page");
assert.match(source, /fetchAllRows<VariantRow>\(client\.from\("product_variants"\)\.select\("\*"\)\.in\("product_id",productIds\)\)/, "Variant loading must remain scoped to the currently loaded product page");
assert.match(source, /setProductTotal\(snapshot\.productTotal\)/, "Summary total must use the cached server-side product count");
assert.match(source, /getOrLoadCached\(cacheKey/, "Catalog and reference data must be cached by ERP scope");
assert.match(source, /invalidateQueryCache\("products:"\)/, "Catalog cache must be invalidated after writes and realtime updates");
assert.match(source, /scope\.userId.*scope\.organizationId.*scope\.branchId/, "Cache key must isolate user, organization and branch");
assert.match(source, /className="table-pagination"/, "Load-more control must be visible after the table");
assert.match(styles, /\.table-pagination\s*\{/, "Pagination control must have a responsive layout");

console.log("Product catalog server-side pagination and scoped variant loading checks passed.");
