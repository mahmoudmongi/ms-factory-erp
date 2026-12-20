import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261220132500_trade_order_register_server_pagination.sql", "utf8");
const page = readFileSync("src/modules/trading/TradingPage.tsx", "utf8");

assert.match(migration, /create or replace function public\.trade_order_register_page\(/);
assert.match(migration, /security invoker/i, "Trade register RPC must preserve caller RLS");
assert.match(migration, /d\.branch_id=p_branch_id/, "Trade register must be branch scoped");
assert.match(migration, /p_document_type in \('sales_order','purchase_order'\)/, "Only order documents may be returned");
assert.match(migration, /limit least\(greatest\(coalesce\(p_limit,100\),1\),200\)/, "Page size must be bounded");
assert.match(migration, /offset greatest\(coalesce\(p_offset,0\),0\)/, "Server offset must be applied");
assert.match(migration, /line_totals as not materialized/, "Full-result quantity and amount aggregates must be calculated in SQL");
assert.match(migration, /'total_count',s\.total_count/);
assert.match(migration, /'quantity_total',s\.quantity_total/);
assert.match(migration, /'amount_total',s\.amount_total/);
assert.match(migration, /from public\.document_lines dl[\s\S]*?where dl\.document_id=pd\.id/, "Only the selected page may load line details");
assert.match(migration, /p_search[\s\S]*?p_from_date[\s\S]*?p_to_date/, "Search and date filters must be handled by PostgreSQL");
assert.match(migration, /revoke all on function public\.trade_order_register_page[\s\S]*?grant execute on function public\.trade_order_register_page[\s\S]*?to authenticated/);

assert.match(page, /rpc\("trade_order_register_page"/, "TradingPage must use the server-side page RPC");
assert.match(page, /p_limit:100/);
assert.match(page, /p_offset:offset/);
assert.match(page, /p_search:query\.trim\(\)\|\|null/);
assert.match(page, /p_from_date:dateRange\.from\|\|null/);
assert.match(page, /const filtered=rows;/, "Search/date filtering must stay server-side so pagination and summary stay aligned");
assert.match(page, /new AbortController\(\)/, "Superseded register requests must be aborted");
assert.match(page, /abortSignal\(controller\.signal\)/, "Every register/reference request must carry the abort signal");
assert.match(page, /orderAbortRef\.current\?\.abort\(\)/, "Starting a newer request must cancel the previous request");
assert.match(page, /setOrderAmountTotal\(Number\(payload\.amount_total\|\|0\)\)/, "Header total must come from the complete filtered result set");
assert.match(page, /setOrderQuantityTotal\(Number\(payload\.quantity_total\|\|0\)\)/);
assert.match(page, /setHasMoreOrders\(offset\+docs\.length<Number\(payload\.total_count\|\|0\)\)/);
assert.doesNotMatch(page, /from\("documents"\)\.select\("id,document_number,document_date,document_type,party_id,status"\)/, "TradingPage must not bulk-fetch the complete order history");
assert.doesNotMatch(page, /from\("document_lines"\)\.select\("id,document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total"\)/, "TradingPage must not bulk-fetch every order line");
assert.doesNotMatch(page, /shownRows|setShownRows/, "Remove client-only fake pagination");
assert.match(page, /onClick=\{\(\)=>void load\(true\)\}/, "Load more must request the next server page");
console.log("Trade order server pagination checks passed.");