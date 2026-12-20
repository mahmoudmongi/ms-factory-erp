import fs from "node:fs";
import assert from "node:assert/strict";

const page = fs.readFileSync("src/modules/trading/ReturnsPage.tsx", "utf8");
const migration = fs.readFileSync("supabase/migrations/20261220134500_return_register_server_pagination.sql", "utf8");
const settlementFix = fs.readFileSync("supabase/migrations/20261220134600_deduplicate_return_invoice_settlements.sql", "utf8");
const queryFix = fs.readFileSync("supabase/migrations/20261220134700_fix_return_register_query_scope.sql", "utf8");

assert.match(page, /rpc\("return_register_page"/, "Returns register must use the server RPC");
assert.match(page, /p_limit:100,p_offset:0/, "Initial page must be bounded");
assert.match(page, /loadMoreReturns/, "Returns register must support incremental page loading");
assert.match(page, /for\(let offset=0;offset<registerSummary\.totalCount;offset\+=200\)/, "Excel export must retrieve every filtered page");
assert.match(page, /registerSummary\.totalBase/, "Base-currency summary must come from the server");
assert.match(page, /registerSummary\.draftCount/, "Draft count must come from the server");
assert.match(page, /invoice_refund_settled_total/, "Refund availability must account for all return settlements on the source invoice");
assert.doesNotMatch(page, /const filteredHeaders=useMemo\(\(\)=>headers\.filter/, "Return filtering must not be repeated in the browser");

assert.match(migration, /security invoker/i, "RPC must preserve caller RLS");
assert.match(migration, /auth\.uid\(\) is null/i, "RPC must require authentication");
assert.match(migration, /private\.has_any_permission/, "RPC must enforce module permissions");
assert.match(migration, /p_branch_id/, "RPC must scope all return rows to the active branch");
assert.match(migration, /p_from_date|p_to_date|p_status|p_party_id|p_currency_code|p_warehouse_id|p_min_amount|p_max_amount/, "RPC must support register filters");
assert.match(migration, /least\(greatest\(coalesce\(p_limit,100\),1\),200\)/i, "RPC must cap page size");
assert.match(migration, /revoke all on function .* from public/i, "RPC must not be executable by PUBLIC");
assert.match(migration, /revoke all on function .* from anon/i, "RPC must not be executable by anon");
assert.match(migration, /grant execute on function .* to authenticated/i, "RPC must be executable by authenticated users");
assert.doesNotMatch(migration, /\b(insert into|update\s+public\.|delete from|truncate)\b/i, "Register RPC must be read-only");

assert.match(settlementFix, /select distinct fr\.invoice_document_id,a\.cash_document_id/, "Invoice refund settlement totals must deduplicate voucher ids before aggregation");
assert.doesNotMatch(queryFix, /summary as \(/i, "The final register query must not contain an invalid unused summary CTE");
assert.match(queryFix, /'total_count',\(select count\(\*\) from filtered_returns\)/, "The final query must return the full filtered count independently of page rows");

console.log("Returns register server pagination contract passed.");
