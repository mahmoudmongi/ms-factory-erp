import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const trading = readFileSync("src/modules/trading/TradingPage.tsx", "utf8");
const treasury = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");

assert.equal((trading.match(/workflowVisibleKeys\.includes\("salesReturns"\)/g) || []).length, 0, "Sales returns must not disappear behind workflow visibility settings");
assert.equal((trading.match(/workflowVisibleKeys\.includes\("purchaseReturns"\)/g) || []).length, 0, "Purchase returns must not disappear behind workflow visibility settings");
assert.match(trading, /salesView==="returns"\?"selected":""/);
assert.match(trading, /purchaseView==="returns"\?"selected":""/);
assert.match(treasury, /\["cash","banks","wallets","transfers","reconciliation"\]/, "Internal transfers must remain a first-class treasury tab");
assert.match(treasury, /vouchersOnly/, "Receipt/payment vouchers must live on their own vouchers-only screen");
assert.match(treasury, /voucherSide==="receipt"\?"selected":""/, "The vouchers screen must have a receipts tab");
assert.match(treasury, /voucherSide==="payment"\?"selected":""/, "The vouchers screen must have a payments tab");

console.log("Sales returns, purchase returns, and internal transfer visibility checks passed.");
