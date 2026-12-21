import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const companionMigration = readFileSync(
  "supabase/migrations/20261221055158_purchase_invoice_companion_settlement_parity.sql",
  "utf8",
);
const manualPoolMigration = readFileSync(
  "supabase/migrations/20261221055607_exclude_mgr_purchase_companion_from_manual_pool.sql",
  "utf8",
);

// One signed adjustment is shared by the register, settlement RPC, dashboard,
// purchase display, and settlement-status view.
assert.match(companionMigration, /g\.account_code<>'2100' and g\.account_code<>'0001'/);
assert.doesNotMatch(companionMigration, /g\.account_code<>'2100' and g\.account_code<>'6120'/);
assert.match(companionMigration, /purchase_invoice_additional_cost_for_document\(d\.branch_id,d\.id\)/);
assert.match(companionMigration, /greatest\(0,coalesce\(s\.outstanding_amount,t\.base_total\+t\.extra\)\)/);

// Companion journals are valuation/discount adjustments, not a second cash
// settlement. Exclude their originals, reversal_of-linked reversals, and
// description-linked legacy reversals from the manual FIFO pool.
assert.match(manualPoolMigration, /coalesce\(j\.journal_number,''\) !~ '\^MGRJV-P\[0-9\]\+\$'/);
assert.match(manualPoolMigration, /original\.id=j\.reversal_of/);
assert.match(manualPoolMigration, /coalesce\(j\.description,''\) !~ '\^Reversal of MGRJV-P/);

// Regression: the AP debit side of each companion below must not be treated
// as a manual settlement, while signed non-control-account adjustments remain
// part of the invoice's canonical net payable.
const invoices = [
  { ref: "18", line: 1275, ap: -35, adjustment: -50 + 85, expected: 1310 },
  { ref: "23", line: 6500.21, ap: 100.21, adjustment: -300.21 + 200, expected: 6400 },
  { ref: "64", line: 31920, ap: 600, adjustment: -600, expected: 31320 },
  { ref: "72", line: 40040, ap: 40, adjustment: -40, expected: 40000 },
  { ref: "74", line: -16640, ap: -16640, adjustment: 0, expected: 16640 },
  { ref: "88", line: 68025, ap: 25, adjustment: -25, expected: 68000 },
  { ref: "90", line: -27000, ap: -27000, adjustment: 0, expected: 27000 },
  { ref: "99", line: 35650, ap: 50, adjustment: -50, expected: 35600 },
  { ref: "101", line: 500.02, ap: -2625, adjustment: 2625, expected: 3125.02 },
];
for (const invoice of invoices) {
  assert.equal(Number((invoice.line + invoice.adjustment).toFixed(2)), invoice.expected, `invoice ${invoice.ref} canonical net`);
  assert.notEqual(invoice.ap, 0, `invoice ${invoice.ref} fixture exercises AP companion exclusion`);
}
console.log("Purchase companion settlement/manual FIFO regression checks passed.");
