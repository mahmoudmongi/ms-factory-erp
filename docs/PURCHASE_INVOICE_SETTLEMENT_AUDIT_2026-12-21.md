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


## Per-journal classification — 22 records reviewed against Manager export

A fresh read-only Production query inspected each complete journal, not only its account-2100 line. The Manager API2 export ZIP supplied in this project was then matched by supplier + invoice reference + amount + invoice date/description.

**Result: all 22 are purchase-invoice companion journals, not independent supplier settlement journals.** Their journal descriptions explicitly say "قيد مصاحب لفاتورة شراء رقم …"; their other lines debit purchase/manufacturing expense accounts (primarily 7200, with freight 6120 and purchase discount 4910 where applicable), rather than cash/bank accounts. Their account-2100 counterpart equals the corresponding Manager purchase invoice net total. No one of these 22 has a Production purchase-invoice row linked to the journal; this is a missing document/import linkage, not evidence that the journal is a separate payment.

| Journal | Supplier | Journal date | Manager invoice total | Manager balance due at export | Manager status |
|---|---|---|---:|---:|---|
| MGRJV-P2 | مصنع MS Factory | 2025-01-20 | 75,536.00 | 0.00 | PaidInFull |
| MGRJV-P13 | مصنع MS Factory | 2025-05-10 | 10,440.00 | 0.00 | PaidInFull |
| MGRJV-P17 | مصنع MS Factory | 2025-05-12 | 10,240.00 | 0.00 | PaidInFull |
| MGRJV-P19 | مصنع MS Factory | 2025-05-18 | 8,850.00 | 0.00 | PaidInFull |
| MGRJV-P27 | مصنع MS Factory | 2025-05-13 | 16,720.00 | 0.00 | PaidInFull |
| MGRJV-P28 | مصنع MS Factory | 2025-05-21 | 8,995.00 | 0.00 | PaidInFull |
| MGRJV-P29 | مصنع MS Factory | 2025-06-04 | 4,000.00 | 0.00 | PaidInFull |
| MGRJV-P35 | مصنع MS Factory | 2025-06-27 | 9,170.00 | 0.00 | PaidInFull |
| MGRJV-P36 | مصنع MS Factory | 2025-06-30 | 17,810.00 | 0.00 | PaidInFull |
| MGRJV-P38 | مصنع MS Factory | 2025-07-30 | 25,474.00 | 0.00 | PaidInFull |
| MGRJV-P39 | مصنع MS Factory | 2025-08-24 | 1,600.00 | 0.00 | PaidInFull |
| MGRJV-P76 | مصنع MS Factory | 2026-05-09 | 14,280.00 | 0.00 | PaidInFull |
| MGRJV-P84 | مصنع MS Factory | 2026-07-22 | 37,360.00 | 0.00 | PaidInFull |
| MGRJV-P89 | مصنع MS Factory | 2026-10-16 | 46,800.00 | 6,800.00 | Overdue |
| MGRJV-P96 | مصنع MS Factory | 2026-10-27 | 1,280.00 | 0.00 | PaidInFull |
| MGRJV-P26 | شكري اسعد | 2025-05-14 | 5,500.00 | 0.00 | PaidInFull |
| MGRJV-P40 | شكري اسعد | 2025-06-05 | 1,000.00 | 0.00 | PaidInFull |
| MGRJV-P77 | شكري اسعد | 2026-05-17 | 1,700.00 | 0.00 | PaidInFull |
| MGRJV-P85 | شكري اسعد | 2026-07-19 | 16,500.00 | 0.00 | PaidInFull |
| MGRJV-P95 | شكري اسعد | 2026-10-27 | 5,400.00 | 0.00 | PaidInFull |
| MGRJV-P79 | مصنع Hook | 2026-05-19 | 1,260.00 | 0.00 | PaidInFull |
| MGRJV-P81 | مصنع Hook | 2026-05-20 | 2,480.00 | 0.00 | PaidInFull |

The 22 Manager invoice totals sum to EGP 322,395.00 (MS Factory 288,555.00; Shukri Asaad 30,100.00; Hook 3,740.00). The source export was generated 2026-12-06, so status/balance values are a snapshot, not proof of later settlement.

### Exact manual-pool effect of these 22 only

Reapplying the Production helper eligibility filters and excluding only these 22 journal numbers (not all companion journals) yields:

| Supplier | Existing manual pool | Pool excluding only these 22 | Difference |
|---|---:|---:|---:|
| مصنع MS Factory | 0.00 | 280,475.00 | +280,475.00 |
| شكري اسعد | 0.00 | 30,100.00 | +30,100.00 |
| مصنع Hook | 300,515.00 | 304,255.00 | +3,740.00 |
| **Total change** | | | **+314,315.00** |

The difference is lower than the EGP 322,395 journal total because the manual pool is floored at zero per supplier; MS Factory's pre-exclusion eligible net was negative EGP 8,080. The earlier +EGP 318,084.79 table above includes all affected companion/reversal rows, not just these 22.

### Accounting disposition

For the **manual FIFO settlement pool**, classify all 22 as **invoice companion journals — exclude from manual settlement pool**. This does **not** mean deleting, reversing, or omitting them from the supplier control ledger. Their payable effect must remain represented by the purchase invoices and their correct allocations.

The Manager export reports 21 as PaidInFull and invoice 89 as Overdue with EGP 6,800 due. Those status flags should be reconciled against actual cash/bank payment records and ERP allocations before any document reconstruction or balance adjustment. In particular, do not infer that a PaidInFull flag proves a corresponding Production cash document has been imported.

**No Production data was changed.** The next Production work is a separate, approval-gated repair of the missing invoice-document/linkage records and their payment/allocation history. The Test-only exclusion logic is consistent with this classification; Production deployment remains unauthorized.
