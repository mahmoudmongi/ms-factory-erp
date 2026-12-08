import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const source = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");
const loadStart = source.indexOf("async function load(force=false){");
const loadEnd = source.indexOf("useErpRealtimeRefresh", loadStart);
assert.ok(loadStart >= 0 && loadEnd > loadStart, "Treasury loader must exist");
const load = source.slice(loadStart, loadEnd);
const shared = load.slice(0, load.indexOf('// Load only the active tab'));

assert.match(shared, /get_treasury_balances/, "Shared balance summary must remain available");
assert.match(shared, /count:"exact",head:true/, "Voucher summary must use a count-only query");
assert.doesNotMatch(shared, /from\("documents"\)|from\("document_lines"\)|from\("cash_document_allocations"\)|from\("cash_transfers"\)|from\("bank_reconciliations"\)/, "Initial tab load must not fetch invoice, allocation, transfer, or reconciliation detail rows");

assert.match(load, /if\(tab==="cash"\|\|tab==="banks"\)\s*\{[\s\S]*?treasury_opening_balances/, "Opening balances must load only for cash and bank tabs");
assert.match(load, /if\(tab==="vouchers"\)\s*\{[\s\S]*?buildVoucherRegisterQuery\(scope\.branchId/, "Voucher register rows must load through the server-side view only in the vouchers tab");
assert.match(load, /else if\(tab==="reconciliation"\)\s*\{[\s\S]*?from\("cash_documents"\)/, "Full voucher history must load only for reconciliation");
assert.match(load, /if\(tab==="vouchers"\)\s*\{[\s\S]*?from\("documents"\)[\s\S]*?from\("document_lines"\)/, "Invoice and line details must load only in the vouchers tab");
assert.match(load, /if\(tab==="transfers"\)\s*\{[\s\S]*?buildTransferRegisterQuery\(scope\.branchId/, "Transfer register must load through its server-side query only in the transfers tab");
assert.match(load, /if\(tab==="reconciliation"\)\s*\{[\s\S]*?from\("bank_reconciliations"\)[\s\S]*?from\("bank_reconciliation_lines"\)[\s\S]*?from\("cash_transfers"\)/, "Reconciliation details and transfer matching history must load only in the reconciliation tab");
assert.match(source, /useEffect\(\(\)=>\{const timer=window\.setTimeout\(\(\)=>void load\(\),250\)/, "Changing tabs and voucher filters must request the corresponding data set with debounce");
assert.match(source, /<strong>\{voucherCount\}<\/strong>/, "Summary card must use the count-only voucher total");

console.log("Treasury tab-scoped loading guards passed.");
