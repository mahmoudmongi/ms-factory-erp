import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const source = readFileSync("src/modules/products/ProductsPage.tsx", "utf8");
const styles = readFileSync("src/ux-polish.css", "utf8");
const variantSortMigration = readFileSync("supabase/migrations/20261208160000_product_register_variant_sort.sql", "utf8");

assert.match(source, /productQuery\.range\(0,productPageSize-1\)/, "Initial catalog load must fetch only the first filtered product page");
assert.match(source, /from\("product_register"\)/, "Product catalog must use the aggregate register view");
assert.match(source, /variants:"variant_count"/, "Variant count sorting must execute in PostgreSQL before pagination");
assert.match(source, /p\.variant_count/, "Variant count display must use the server aggregate");
assert.doesNotMatch(source, /sortKey==="variants"\?p\.variants\.length/, "Variant count must not be sorted from only the loaded client rows");
assert.match(variantSortMigration, /security_invoker=true/i);
assert.match(variantSortMigration, /count\(\*\)::bigint as variant_count/);
assert.doesNotMatch(source, /fetchAllRows<ProductRow>\(supabase\.from\("products"/, "Initial catalog load must not fetch every product row");
assert.match(source, /async function loadMoreProducts\(\)/, "Catalog must expose an explicit load-more action");
assert.match(source, /\.order\(sortColumns\[sortKey\].*\.range\(from,to\)/, "Load-more must preserve server-side sorting across pages");
assert.match(source, /productQuery\.or\(/, "Catalog search must execute in PostgreSQL");
assert.match(source, /productQuery\.eq\("product_kind",filter\)/, "Product type filter must execute in PostgreSQL");
assert.match(source, /productQuery\.gte\("created_at"/, "Start date filter must execute in PostgreSQL");
assert.match(source, /productQuery\.lte\("created_at"/, "End date filter must execute in PostgreSQL");
assert.match(source, /setTimeout\(\(\)=>\{ if\(isActive\) void load\(true\); \},250\)/, "Search and filter changes must refresh the server page, deferred while the warehouses hub tab is hidden and flushed on activation");
assert.match(source, /fetchRowsInChunks<VariantRow>\(\(chunk\)=>client\.from\("product_variants"\)\.select\("id,product_id,size_code,color_code,color_id,barcode,attributes,is_active"\)\.in\("product_id",chunk\),productIds\)/, "Variant loading must remain scoped to the currently loaded product page (chunked id lists, explicit columns)");
assert.match(source, /setProductTotal\(snapshot\.productTotal\)/, "Summary total must use the cached server-side product count");
assert.match(source, /getOrLoadCached\(cacheKey/, "Catalog and reference data must be cached by ERP scope");
assert.match(source, /invalidateQueryCache\("products:"\)/, "Catalog cache must be invalidated after writes and realtime updates");
assert.match(source, /scope\.userId.*scope\.organizationId.*scope\.branchId/, "Cache key must isolate user, organization and branch");
assert.match(source, /className="table-pagination"/, "Load-more control must be visible after the table");
assert.match(styles, /\.table-pagination\s*\{/, "Pagination control must have a responsive layout");

console.log("Product catalog server-side pagination and scoped variant loading checks passed.");
