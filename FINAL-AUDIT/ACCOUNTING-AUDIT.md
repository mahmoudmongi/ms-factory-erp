# ACCOUNTING AUDIT — MS Factory ERP

**Stage:** 2 · **Date:** 2026-12-27 · **Mode:** independent recomputation from raw rows, both environments

## 1. Ledger integrity (independent of application code)

| Check | Test | Production |
|---|---|---|
| Posted journals | 1,244 | 1,268 (+130 cancelled) |
| Sum(debit) vs sum(credit) | 16,963,556.43 = 16,963,556.43 | 20,328,300.93 = 20,328,300.93 |
| Journals where |debit − credit| > 0.001 | **0** | **0** |
| Journal lines | 2,844 | 3,269 |

## 2. Control accounts (debit − credit from posted journals)

| Account | Test | Production | Cross-check |
|---|---|---|---|
| 1100 cash | — | 0.00 | — |
| 1110 banks | — | 28,742.00 | — |
| 1200 customers | 49,409.00 | 130,739.00 | parties recomputed separately (§4) |
| 1300 raw materials | 196,409.37 | 165,610.28 | — |
| 1310 WIP | 33,326.41 | 0.00 | Production WIP cleared |
| 1320 finished goods | 263,791.45 | 357,107.93 | — |
| 2100 suppliers | −153,577.52 | −70,703.72 | suppliers + subcontractors |
| 2210 accrued manufacturing | 5,351.00 | −5,332.30 | offset exactly by 3900 suspense +5,332.30 |
| 4100 sales | −2,763,166.74 | −3,093,946.74 | — |
| 4200 sales returns | 161,330.00 | 174,280.00 | — |
| 5100 COGS | 2,158,357.36 | 2,323,212.48 | — |
| 6400 stock variance losses | 0.00 | **1,029.04** | matches the owner-mandated figure |

## 3. Inventory ↔ GL reconciliation

| Environment | `inventory_valuation` total | GL (1300+1310+1320+1330+1340) | Difference |
|---|---|---|---|
| Production | 522,718.21 | 522,718.22 | **0.01** (rounding) |
| Test | 428,719.68 | 493,527.22 | **64,807.54** |

Production ties to one cent and is consistent with the 2026-12-24 reconciliation (505,111.93 stocked +
17,606.28 WIP = 522,718.21). **Test does not tie** — proof that Test carries unreconciled QA data and
cannot serve as valuation acceptance evidence as it stands (ISSUE-007).

## 4. Party balances

`party_balances(p_organization_id, p_as_of_date)` recomputes from `documents` + `private.document_net_amounts`
and is gated by `private.has_org_permission(...)`. Note: it takes an **organization** id — passing a
branch id returns `Party balance permission required`, which is a caller mistake, not a defect
(verified during this audit). On 2026-12-24 the recomputation matched GL exactly; 2100 is still exactly
−70,703.72 today, and 1200 moved to 130,739.00 consistent with later activity. Re-proving equality is
test ACC-15.

## 5. Settlement

`invoice_settlement_status` vs posted voucher allocations: **0 mismatches** on both environments.

## 6. VAT

`documents.tax_rate_applied = 0` for **all 252** posted invoices on Production (232 on Test),
`tax_amount` sums to 0, GL 2200 has no balance, and header-vs-lines tax arithmetic shows 0 mismatches.
Conclusion: VAT has never been applied in live data. The 14 % logic exists and is unit-tested but is
**unproven in production** — it must be proven on Test/PGlite (ACC-07/ACC-08), and whether the company
should charge VAT must be confirmed by the owner (ISSUE-012).

## 7. Findings

| ID | Finding | Severity |
|---|---|---|
| ISSUE-006 | Production valuation vs GL differs by 0.01 | P3 |
| ISSUE-007 | Test valuation vs GL differs by 64,807.54 | P2 (blocks Test acceptance) |
| ISSUE-012 | VAT never applied in live data; 14 % path unproven outside tests | P3 |

## 8. Assessment

Ledger-level accounting is **sound**: every posted journal balances, every posted invoice has a journal,
allocations never exceed invoices, currencies never mismatch, and Production inventory value ties to the
GL to one cent. What remains unproven is the *behaviour* of the posting rules under adversarial input —
closed period, over-allocation, credit limit, VAT, concurrency — which is stage 3.
