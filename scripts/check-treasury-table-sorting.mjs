import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const treasury = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");
const styles = readFileSync("src/ux-polish.css", "utf8");
const migration = readFileSync("supabase/migrations/20261208150000_treasury_voucher_register_views.sql", "utf8");

assert.match(treasury, /function sortableTh\(label:string,key:string\)/, "Treasury headers must share a click-to-sort control");
assert.match(treasury, /function sortTableRows<T>\(rows:T\[\],getters:Record<string,\(row:T\)=>unknown>\)/, "Treasury rows must be sorted in React state-derived data, not by mutating the DOM");
for (const token of ["activeCashBoxes", "wallets", "banks", "activeReconLines"]) {
  assert.match(treasury, new RegExp("sortTableRows\\(" + token + ","), token + " table must support sorting");
}
assert.match(treasury, /function buildVoucherRegisterQuery\(branchId:string,selectFields:string,head=false\)/, "Voucher register must build a server-side query");
assert.match(treasury, /from\("cash_voucher_register"\)/, "Voucher register must use the RLS-safe SQL view");
assert.match(treasury, /\.range\(voucherPage\*voucherPageSize,\(voucherPage\+1\)\*voucherPageSize-1\)/, "Voucher register must paginate in PostgreSQL");
assert.match(treasury, /\.order\(sortColumn,\{ascending,nullsFirst:false\}\)\.order\("id",\{ascending:true\}\)/, "Voucher register must use server-side sorting and deterministic tie-break");
assert.match(treasury, /fetchAllRows<any>\(buildVoucherRegisterQuery/, "Voucher export must include all filtered server pages");
assert.match(treasury, /from\("cash_invoice_allocation_reservations"\)/, "Voucher invoice reservations must be aggregated in PostgreSQL");
assert.match(treasury, /filtered\.map\(v=>/, "Voucher table must render the already sorted server page");
assert.match(treasury, /function buildTransferRegisterQuery\(branchId:string,selectFields:string,head=false\)/, "Transfer register must build a server-side query");
assert.match(treasury, /from\("cash_transfer_register"\)/, "Transfer register must use the RLS-safe SQL view");
assert.match(treasury, /\.range\(transferPage\*voucherPageSize,\(transferPage\+1\)\*voucherPageSize-1\)/, "Transfer register must paginate in PostgreSQL");
assert.match(treasury, /fetchAllRows<any>\(buildTransferRegisterQuery/, "Transfer export must include all filtered server pages");
assert.match(treasury, /filteredTransfers\.map\(v=>/, "Transfer table must render the already sorted server page");
const transferMigration = readFileSync("supabase/migrations/20261208152000_treasury_transfer_register_view.sql", "utf8");
assert.match(transferMigration, /security_invoker=true/i);
assert.match(transferMigration, /private\.has_any_permission\(array\['treasury\.view'/);
for (const token of ["cash:code", "wallet:name", "bank:balance", "voucher:date", "transfer:amount", "recon:description"]) {
  assert.ok(treasury.includes(token), "Missing sortable field " + token);
}
assert.match(styles, /\.table-sort-trigger:focus-visible/, "Sort controls must have a visible keyboard focus style");
assert.match(migration, /security_invoker=true/i);
assert.match(migration, /private\.has_any_permission\(array\['treasury\.view'/);
assert.match(migration, /revoke all on public\.cash_voucher_register,public\.cash_invoice_allocation_reservations from anon,public/i);

console.log("Treasury table sorting contracts passed for cash, banks, wallets, vouchers, transfers and reconciliation.");
