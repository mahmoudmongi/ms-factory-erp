import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const purchase = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const sales = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
const treasury = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");

for (const [name, source] of [["purchase", purchase], ["sales", sales]]) {
  assert.match(source, /function productSearchLabel\(product:Product\)\{return ar\?product\.name_ar:/, name + " product selector must display the product name, not SKU");
  assert.match(source, /function unitName\(code:string\)/, name + " unit selector must resolve a human-readable unit name");
  assert.doesNotMatch(source, /\{p\.party_code\} · \{ar\?p\.name_ar/, name + " party selector must not expose party codes");
  assert.doesNotMatch(source, /\{w\.code\} · \{ar\?w\.name_ar/, name + " warehouse selector must not expose warehouse codes");
  assert.doesNotMatch(source, /<option key=\{c\.code\} value=\{c\.code\}>\{c\.code\}<\/option>/, name + " currency selector must show the currency name");
}
assert.doesNotMatch(treasury, /\{p\.party_code\} · \{partyName\(/, "Treasury party selector must show names only");
assert.doesNotMatch(treasury, /\{a\.account_code\} · \{ar\?a\.name_ar/, "Treasury account selectors must show names only");
assert.doesNotMatch(treasury, /\{b\.bank_code\} · \{ar\?b\.bank_name_ar/, "Treasury bank selector must show the bank name only");
assert.doesNotMatch(treasury, /a\.bank_code\+.*wallet_code/, "Treasury tender and transfer selectors must not prefix names with account codes");

console.log("Names-only entity dropdown checks passed.");
