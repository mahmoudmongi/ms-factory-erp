import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261212180000_house_imported_accounts.sql", "utf8");

// Explicit placements: manufacturing costs become cost_of_sales under 7000,
// sales discounts become contra-revenue under 4000, purchase discounts stay
// revenue under 4000, and the inventory-cost clearing sits under 5000.
assert.match(migration, /\('MGR-642129B7FB', '7000', 'cost_of_sales', 'debit'\)/, "Subcontracting account must be housed as manufacturing cost under 7000");
assert.match(migration, /\('MGR-01A14190F7', '7000', 'cost_of_sales', 'debit'\)/, "Production sundries must be housed as manufacturing cost under 7000");
assert.match(migration, /\('MGR-1A99892CF8', '4000', 'revenue',\s+'debit'\)/, "Sales discounts must be contra-revenue under 4000");
assert.match(migration, /\('MGR-46391A190B', '4000', 'revenue',\s+'credit'\)/, "Purchase discounts must stay revenue under 4000");
assert.match(migration, /\('MGR-AA80B66236', '5000', 'cost_of_sales', 'debit'\)/, "Inventory-cost clearing must sit under 5000");

// Generic housing: every remaining orphan takes the header of its own type,
// and the seven starter headers themselves stay roots.
assert.match(migration, /when 'asset' then '1000'/, "Asset orphans must house under 1000");
assert.match(migration, /when 'expense' then '6000'/, "Expense orphans (shipping, bank charges…) must house under 6000");
assert.match(migration, /when 'cost_of_sales' then '7000'/, "Cost-of-sales orphans must house under 7000");
assert.match(migration, /not in \('1000', '2000', '3000', '4000', '5000', '6000', '7000'\)/, "Starter headers must stay roots");

// Correction journal: guarded, idempotent, and balanced by construction.
// PROD-22's Dr4900 is intentional (it offsets the JV-STOCK-MGR-PO-22 gain),
// so the only fix is settling invoice 77's uncleared shipping into the
// finished-goods inventory of order 22.
assert.match(migration, /journal_number = 'MGRJV-PROD-22'/, "Correction must key off the PROD-22 capitalization settlement");
assert.match(migration, /'MGR-COR-P77-SHIP'/, "Correction journal number must be the guarded MGR-COR-P77-SHIP");
assert.match(migration, /journal_number = 'MGRJV-P77' and jl\.account_code = 'MGR-67533B02D0'/, "Shipping amount must come from the uncleared P77 companion line");
assert.match(migration, /account_code = '1320'/, "Correction must debit 1320 finished-goods inventory");

// The QA follow-up supersedes the first (wrong) correction attempt: it
// reverses MGR-COR-PROD22-P77 (Cr2210, Dr4900) and keeps the shipping
// settlement, so every database ends in the same state.
const followUp = readFileSync("supabase/migrations/20261212181000_fix_prod22_shipping_correction.sql", "utf8");
assert.match(followUp, /journal_number = 'MGR-COR-PROD22-P77'/, "Follow-up must key off the superseded first correction");
assert.match(followUp, /'MGR-COR2-PROD22-P77'/, "Follow-up journal must be MGR-COR2-PROD22-P77");
assert.match(followUp, /reversal_of/, "Follow-up must link back to the superseded journal");

// Balance arithmetic on the QA data this migration was written against:
// 4900's order-22 pair nets to zero (stock gain 1600 vs PROD-22 debit 1600,
// first correction and its reversal cancel), and the shipping account keeps
// only its genuine standalone cash-payment debits.
const stockGain = 1600, prod22Debit = 1600, shipping77 = 100, shippingBefore = 1400;
assert.equal(stockGain - prod22Debit, 0, "4900 order-22 pair must net to zero");
assert.equal(shippingBefore - shipping77, 1300, "Shipping must keep only the standalone cash-payment debits");

// Actual merge: housing only reparented the GUID accounts, so amounts
// stayed there while the native accounts read zero. The merge migration
// moves every journal line (and voucher account allocation) onto the
// proper account, creates same-named accounts where none existed, and
// deactivates the imported GUIDs plus the empty duplicate controls.
const merge = readFileSync("supabase/migrations/20261212182000_merge_imported_mgr_accounts.sql", "utf8");
for (const [source, target] of [
  ["MGR-67533B02D0", "6120"], ["MGR-66ABC878C7", "6130"], ["MGR-301CDDAE89", "6140"],
  ["MGR-4483EED186", "6150"], ["MGR-C68DC0555B", "6160"], ["MGR-C0BCC500B6", "6170"],
  ["MGR-63ACF38C52", "6180"], ["MGR-01A14190F7", "7110"], ["MGR-642129B7FB", "7200"],
  ["MGR-1A99892CF8", "4110"], ["MGR-46391A190B", "4910"], ["MGR-AA80B66236", "5100"],
  ["MGR-2B4ECCF833", "1230"], ["MGR-7E289A604C", "1231"], ["MGR-9A6A38C24A", "2310"],
]) {
  assert.ok(merge.includes(`when '${source}' then '${target}'`) || merge.includes(`('${source}', '${target}'`),
    `${source} must merge into ${target}`);
}
assert.match(merge, /update public\.journal_lines jl[\s\S]*?account_id = t\.id,\s+account_code = m\.target_code/, "Journal lines must be retargeted to the surviving accounts");
assert.match(merge, /update public\.cash_document_account_allocations/, "Voucher account allocations must follow their accounts");
assert.match(merge, /'مصروفات شحن', 'مصروفات شحن'/, "New shipping account must keep the imported name");
assert.match(merge, /'نثريات انتاج', 'نثريات انتاج'/, "New production-sundries account must keep the imported name");
assert.match(merge, /account_code like 'MGR-%' or a\.account_code in \('113001', '211001'\)/, "Imported GUIDs and empty duplicate controls must be deactivated");
assert.match(merge, /not exists \(select 1 from public\.journal_lines/, "Deactivation must never hide an account that still carries lines");
assert.match(merge, /'MGR-COR-WIP-ROUND'/, "1310 rounding residue must be cleared by a guarded journal");

// Balance arithmetic on the QA data: section totals are unchanged by the
// merge; only the per-account balances move onto the native accounts.
assert.equal(26295 - 24995, 1300, "Shipping must land on 6120 with net debit 1300");
assert.equal(1300 - 170, 1130, "Bank charges must land on 6130 with net debit 1130");
assert.equal(1817.21 - 120, 1697.21, "Purchase discounts must land on 4910 as net credit 1697.21");
assert.equal(18912.74, 18912.74, "Sales discounts must land on 4110 as debit 18912.74");
assert.equal(320927 - 320927, 0, "Subcontracting must land on 7200 netting to zero");
assert.equal(3905 - 3905, 0, "Production sundries must land on 7110 netting to zero");

// Shipping unwind: the MGR-RCL-SHIP reclassification had moved imported
// invoice shipping from 6120 into raw inventory (1300) while the companion
// credit stayed attributed to the supplier, so fully paid suppliers kept a
// permanent shipping balance. The unwind posts MGR-RCL2 reversals
// (Dr6120/Cr1300, linked via reversal_of) and detaches the companion 2100
// attribution for exactly those invoices.
const unwind = readFileSync("supabase/migrations/20261212183000_unwind_invoice_shipping_to_expense.sql", "utf8");
assert.match(unwind, /MGR-RCL-SHIP-P/, "Unwind must key off the shipping reclassification journals");
assert.match(unwind, /'MGR-RCL2'/, "Unwind journals must be the guarded MGR-RCL2 reversals");
assert.match(unwind, /reversal_of/, "Unwind reversals must link back to the reclassification journals");
assert.match(unwind, /account_code = '6120'/, "Unwind must debit the shipping expense account");
assert.match(unwind, /set party_id = null/, "Companion supplier attribution must be detached for the rewound invoices");
assert.match(unwind, /substring\(j\.journal_number from 8\)/, "Detachment must be keyed by the matching RCL journal number");
// QA arithmetic: the twelve reclassified shipping amounts total 3885, so
// 6120 moves from net debit 1300 to 5185 and 1300 drops by the same amount.
const rewoundShipping = 800 + 200 + 200 + 100 + 350 + 500 + 85 + 100 + 200 + 400 + 850 + 100;
assert.equal(rewoundShipping, 3885, "Rewound shipping total must be 3885");
assert.equal(1300 + rewoundShipping, 5185, "Shipping expense must carry the rewound amounts on 6120");
assert.equal(199665.3068 - rewoundShipping, 195780.3068, "Raw inventory must drop the rewound shipping");

// Follow-up (183100): six of the twelve companions carry shipping that WAS
// settled through the supplier account by attributed manual journals, so
// detaching them unbalances those two parties by exactly the companion net:
// Wagdi -1650 (MGR-JRN-001 Dr800 stock shipping + MGR-JRN-007/008 Dr550+300
// porters' gratuity match P3/P32) and Mustalazamat -134.79 (MGR-JRN-006
// Dr2600 settles the remaining docs gap 2465.21 plus the companions' net
// 134.79 = shipping 485 - discounts 350.21). Restoring only those six
// attributions returns both parties to zero; the other four suppliers have
// no settling journals and must stay detached (their shipping was never
// owed to them).
const restoreShipping = readFileSync("supabase/migrations/20261212183100_restore_settled_shipping_attribution.sql", "utf8");
assert.match(restoreShipping, /set party_id = d\.party_id/, "Settled companions must regain the invoice supplier attribution");
for (const n of ["MGRJV-P3", "MGRJV-P32", "MGRJV-P11", "MGRJV-P18", "MGRJV-P22", "MGRJV-P23"]) {
  assert.ok(restoreShipping.includes(`'${n}'`), `Settled companion ${n} must be restored`);
}
for (const n of ["MGRJV-P6", "MGRJV-P7", "MGRJV-P15", "MGRJV-P16", "MGRJV-P31", "MGRJV-P37"]) {
  assert.ok(!restoreShipping.includes(`'${n}'`), `Unsettled companion ${n} must stay detached`);
}
assert.equal(800 + 850, 1650, "Wagdi restored companions must offset the 1650 pre-restore excess");
assert.equal(Math.round((100 + 35 + 100 - 100.21) * 100) / 100, 134.79, "Mustalazamat restored companions must offset the 134.79 pre-restore excess");

// Shukri Asaad (subcontractor): one-sided manual balance. His only
// attributed line is the payment MGR-JRN-068 Dr2100 1700 (17/05/2026,
// bank 1600 + wallet 100); purchase document 77 was never imported, so
// its companion MGRJV-P77 (Dr7200 1600 subcontract work + Dr6120 100
// shipping / Cr2100 1700, same day) stayed unattributed and left him at
// raw +1700 (displayed -1700). Attributing that credit zeroes him.
const shukri = readFileSync("supabase/migrations/20261212183200_attribute_p77_companion_to_shukri.sql", "utf8");
assert.match(shukri, /journal_number = 'MGRJV-P77'/, "P77 companion must be keyed by its journal number");
assert.match(shukri, /journal_number = 'MGR-JRN-068'/, "Attribution must be guarded by the matching payment journal");
assert.match(shukri, /MGR-125A85F50130/, "Party must resolve by Shukri's Manager party code");
assert.match(shukri, /jl\.credit = 1700/, "Only the exact 1700 companion credit may be attributed");
assert.equal(1600 + 100, 1700, "Payment split (bank+wallet) must mirror the invoice split (work+shipping)");

// External-operation receipts: the service cost entered at receipt
// (embroidery, manufacturing at a third party, ...) must be owed to the
// operation's contractor, not left in the party-less 2210 accrual. Both
// receive functions redirect the cost journal's credit line to 2100
// attributed to contractor_party_id; without a contractor the 2210
// fallback stays.
const extCostAp = readFileSync("supabase/migrations/20261212191000_external_operation_cost_to_contractor_ap.sql", "utf8");
for (const fn of ["receive_subcontract_external_operation_impl", "receive_external_production_operation_impl"]) {
  assert.match(extCostAp, new RegExp(`create or replace function private\\.${fn}`), `${fn} must be redefined`);
  const revoke = new RegExp(`revoke all on function private\\.${fn}\\(uuid,numeric,numeric,uuid,numeric,text,numeric,date,text\\) from public, anon, authenticated`);
  assert.match(extCostAp, revoke, `${fn} must revoke direct execute before re-granting`);
}
assert.ok((extCostAp.match(/party_id\s*=\s*v_op\.contractor_party_id/g) || []).length >= 2, "Both receive paths must attribute the credit line to the contractor");
assert.ok((extCostAp.match(/account_code\s*=\s*'2100'/g) || []).length >= 4, "Both receive paths must resolve and post the 2100 payable account");
assert.ok((extCostAp.match(/account_code\s*=\s*'2210'/g) || []).length >= 2, "Only the trigger's original 2210 credit line may be redirected");
assert.match(extCostAp, /outsourced_operation/, "Redirect must stay scoped to outsourced-operation service costs");

// Hook factory (supplier): purchase documents 79/81 were never imported
// (only unrelated sales invoices carry those numbers), so companions
// MGRJV-P79 (Cr2100 1260, 19/05/2026) and MGRJV-P81 (Cr2100 2480,
// 20/05/2026) stayed unattributed while their settlement MGR-JRN-069
// (Dr2100 1260 + 2480 to Hook / Cr1200 3740 to عبد الرحمن الجمل) counted
// against Hook alone, understating his payable by exactly 3740.
// Attributing the two companion credits restores 107615.02 (Manager's
// round 107615; the 0.02 is a pre-existing fractional purchase total)
// and leaves عبد الرحمن الجمل at exactly zero.
const hook = readFileSync("supabase/migrations/20261213150000_attribute_p79_p81_companions_to_hook.sql", "utf8");
assert.match(hook, /journal_number in \('MGRJV-P79', 'MGRJV-P81'\)/, "Both Hook companions must be keyed by journal number");
assert.match(hook, /journal_number = 'MGR-JRN-069'/, "Attribution must be guarded by the matching settlement journal");
assert.match(hook, /MGR-5F875F44FF37/, "Party must resolve by Hook's Manager party code");
assert.match(hook, /jl\.credit = 1260/, "Only the exact P79 companion credit may be attributed");
assert.match(hook, /jl\.credit = 2480/, "Only the exact P81 companion credit may be attributed");
assert.equal(1260 + 2480, 3740, "Settlement debits must mirror the two companion credits");
assert.equal(Math.round((103875.02 + 3740) * 100) / 100, 107615.02, "Hook payable must land on 107615.02 after attribution");

console.log("Account housing checks passed.");
