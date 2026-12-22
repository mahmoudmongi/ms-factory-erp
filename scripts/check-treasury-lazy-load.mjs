import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const source = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");
const loadStart = source.indexOf("async function load(force=false){");
const loadEnd = source.indexOf("useErpRealtimeRefresh", loadStart);
assert.ok(loadStart >= 0 && loadEnd > loadStart, "Treasury loader must exist");
const load = source.slice(loadStart, loadEnd);
const shared = load.slice(0, load.indexOf('// Load only the active tab'));

assert.ok(shared.includes("financialReports.treasuryBalances(") && readFileSync("src/lib/financialReports.ts","utf8").includes('"get_treasury_balances"'), "Shared balance summary must remain available");
assert.match(shared, /count:"exact",head:true/, "Voucher summary must use a count-only query");
assert.doesNotMatch(shared, /from\("cash_document_allocations"\)|from\("cash_transfers"\)|from\("bank_reconciliations"\)/, "Initial tab load must not fetch allocation, transfer, or reconciliation detail rows");
assert.match(shared, /loadVoucherReferences\(scope,referenceKey,force\)/, "The always-visible voucher form must load its party and posted-invoice references through the cached loader");

assert.match(load, /if\(tab==="cash"\|\|tab==="banks"\)\s*\{[\s\S]*?treasury_opening_balances/, "Opening balances must load only for cash and bank tabs");
assert.match(load, /if\(tab==="vouchers"\)\s*\{[\s\S]*?loadVoucherRegisterPage\(scope\)/, "Voucher register rows must load only in the vouchers tab");
assert.match(source, /async function loadVoucherRegisterPage\(scope:\{branchId:string\}\)\{[\s\S]*?cash_voucher_register_page[\s\S]*?buildVoucherRegisterQuery\(scope\.branchId,voucherRegisterFields\)/, "Voucher page RPC must keep the server-side view as a safe fallback");
assert.doesNotMatch(load, /from\("cash_documents"\)\.select\("id,document_number|from\("bank_reconciliation_lines"\)|from\("cash_transfers"\)/, "Reconciliation tab loader must not fetch full voucher, line or transfer histories");
const refStart = source.indexOf("async function loadVoucherReferences");
const refEnd = source.indexOf("async function load(", refStart);
assert.ok(refStart >= 0 && refEnd > refStart, "Voucher reference loader must exist");
const refLoader = source.slice(refStart, refEnd);
assert.ok(refLoader.includes("financialReports.treasuryPickerDisplay(") && readFileSync("src/lib/financialReports.ts","utf8").includes('"treasury_invoice_picker_display"'), "Invoice settlements must use the shared branch-scoped report service");
assert.match(refLoader, /p_open_only:true/, "Voucher picker must load only open invoices (outstanding or returned amounts) via the RPC open-only filter");
assert.doesNotMatch(refLoader, /from\("document_lines"\)/, "Voucher invoice totals must be computed server-side, not by downloading document lines");
assert.match(refLoader, /referenceKey\+"open-invoices"/, "Invoice references must use the scoped treasury cache key");
assert.match(load, /if\(tab==="transfers"\)\s*\{[\s\S]*?buildTransferRegisterQuery\(scope\.branchId/, "Transfer register must load through its server-side query only in the transfers tab");
assert.match(load, /if\(tab==="reconciliation"\)\s*\{[\s\S]*?from\("bank_reconciliations"\)/, "Only reconciliation headers may load in the tab loader");
assert.match(source, /if\(tab!=="reconciliation"\|\|!activeRecon\|\|!db\)[\s\S]*?from\("bank_reconciliation_lines"\)[\s\S]*?eq\("reconciliation_id",activeRecon\.id\)[\s\S]*?from\("cash_documents"\)[\s\S]*?eq\("bank_account_id",activeRecon\.bank_account_id\)[\s\S]*?from\("cash_transfers"\)[\s\S]*?destination_bank_account_id\.eq\.\$\{activeRecon\.bank_account_id\}[\s\S]*?setReconciliationLines\([\s\S]*?setVouchers\([\s\S]*?setTransfers\(/, "Only the selected reconciliation and its matching bank movements may be fetched");
assert.match(source, /reconRefreshKey/, "Reconciliation detail refresh must run after matching and completing a reconciliation");
assert.match(source, /useEffect\(\(\)=>\{const timer=window\.setTimeout\(\(\)=>\{if\(isActive\)void load\(\);\},250\)/, "Changing tabs and voucher filters must request the corresponding data set with debounce, deferred while the workspace is hidden and flushed on activation");
assert.match(source, /<strong>\{voucherCount\}<\/strong>/, "Summary card must use the count-only voucher total");

console.log("Treasury tab-scoped loading guards passed.");
