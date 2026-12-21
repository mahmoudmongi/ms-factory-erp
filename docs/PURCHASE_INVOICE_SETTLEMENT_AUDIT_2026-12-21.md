# Purchase invoice settlement / companion journal audit — 2026-12-21

## Scope and safety

Read-only audit of Production project `kgnucuzqiauufyiageez`, main branch `614f90b7-0da2-4d21-9e5d-d795d775a9d8`. No Production schema, journal, payment allocation, invoice, stock, or migration-ledger data was changed.

The Test/CI code change excludes Manager companion journals matching `MGRJV-P[0-9]+`, their direct reversals, and legacy description-based reversals from the manual FIFO pool. This changes the supplier-account manual pool, so it must not be promoted to Production until the orphaned companion records are reconciled and accounting approves the expected balance treatment.

## Exact read-only pool comparison

Recomputed the old and proposed helper behavior using the same Production eligibility filters as `private.invoice_manual_settlement_pool` for supplier account `2100`, grouped by branch and party. Values are EGP.

| Supplier / party | Existing pool | Proposed pool after excluding companions | Change to pool | Affected journal-party rows |
|---|---:|---:|---:|---:|
| مصنع MS Factory | 0.00 | 280,475.00 | +280,475.00 | 15 |
| شكري اسعد | 0.00 | 30,100.00 | +30,100.00 | 5 |
| مصنع Hook | 300,515.00 | 306,280.00 | +5,765.00 | 8 |
| وجدي جرجس | 120,550.00 | 122,200.00 | +1,650.00 | 4 |
| مستلزمات | 2,465.21 | 2,600.00 | +134.79 | 4 |
| علاء صفار | 40,040.00 | 40,000.00 | -40.00 | 1 |
| محمد علامة | 0.00 | 0.00 | 0.00 | 2 |
| **Total net change** | | | **+318,084.79** | **39** |

A positive change here means the proposed helper would increase the manual FIFO pool available for allocation. It does not mean a cash payment or an approved vendor-balance adjustment.

## Orphaned companion records

Of the 39 supplier-party journal rows affected by the proposed exclusion, **22 companion journals have no matching Production purchase-invoice document with the same branch and document number**:

- مصنع MS Factory: 15 journals (invoice numbers 2, 13, 17, 19, 27, 28, 29, 35, 36, 38, 39, 76, 84, 89, 96); net account-2100 journal amount: EGP -288,555.
- شكري اسعد: 5 journals (26, 40, 77, 85, 95); net account-2100 journal amount: EGP -30,100.
- مصنع Hook: 2 journals (79, 81); net account-2100 journal amount: EGP -3,740.

The remaining affected records include posted purchase invoices and, for Hook invoices 74/90 and Wajdi invoice 78, reversal pairs that net to zero for the corresponding companion/reversal amount. Six additional companion journal lines with no `party_id` exist; they do not enter the party-based manual pool calculation.

The 22 orphaned records are a material unresolved data-integrity/accounting question. Excluding them from FIFO without proving where their payable effect is represented could understate or overstate supplier outstanding balances. Conversely, counting them as manual settlement could also misclassify non-cash invoice adjustments as settlement. Do not assume either treatment.

## Other invoice-register reconciliation

Nine posted purchase invoices with companion journals were compared with the available Manager export (which only runs through 2026-12-06; it does not cover later Production activity). The previous audit found these Manager totals versus the old register:

| Invoice ref | Manager total | Old register |
|---|---:|---:|
| 18 | 1,310.00 | 1,225.00 |
| 23 | 6,400.00 | 6,200.00 |
| 64 | 31,320.00 | 31,320.00 |
| 72 | 40,000.00 | 40,000.00 |
| 74 | 16,640.00 | 33,280.00 |
| 88 | 68,000.00 | 68,000.00 |
| 90 | 27,000.00 | 54,000.00 |
| 99 | 35,650.00 | 35,600.00 |
| 101 | 3,125.02 | 3,125.02 |

Payment allocations already exceed the Manager totals by EGP 25 for invoice 88 and EGP 50 for invoice 99. Do not reallocate or alter them without accounting approval.

## Required approval gate

Before any Production rollout of the companion/manual-pool correction, obtain a signed accounting disposition for each of the 22 orphaned companions and a per-party/per-invoice reconciliation proving where each amount is represented. Then produce a forward-only migration plan, backup confirmation, rollback plan, and a reviewed expected before/after settlement report. No Production migration, journal edit, or payment allocation change is authorized by this audit.
