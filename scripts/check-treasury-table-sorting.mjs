import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const treasury = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");
const styles = readFileSync("src/ux-polish.css", "utf8");

assert.match(treasury, /function sortableTh\(label:string,key:string\)/, "Treasury headers must share a click-to-sort control");
assert.match(treasury, /function sortTableRows<T>\(rows:T\[\],getters:Record<string,\(row:T\)=>unknown>\)/, "Treasury rows must be sorted in React state-derived data, not by mutating the DOM");
for (const token of ["cashBoxes", "wallets", "banks", "filtered", "filteredTransfers", "activeReconLines"]) {
  assert.match(treasury, new RegExp("sortTableRows\\(" + token + ","), token + " table must support sorting");
}
for (const token of ["cash:code", "wallet:name", "bank:balance", "voucher:date", "transfer:amount", "recon:description"]) {
  assert.ok(treasury.includes(token), "Missing sortable field " + token);
}
assert.match(styles, /\.table-sort-trigger:focus-visible/, "Sort controls must have a visible keyboard focus style");

console.log("Treasury table sorting contracts passed for cash, banks, wallets, vouchers, transfers and reconciliation.");
