# FUNCTIONAL AUDIT — MS Factory ERP

**Stage:** 2 (structural and data-level only) · **Date:** 2026-12-27
**Status: PARTIAL.** Interactive end-to-end journeys are `BLOCKED` (no authenticated browser session and
no write access on Test without owner approval). What follows is what the data and code actually prove.

## 1. What is proven at data/code level

| Module | Proven fact | Evidence |
|---|---|---|
| Sales | Every posted sales invoice (155 on Production) has a journal, lines, and settlement rows; no invoice is line-less | DATABASE-AUDIT §2 |
| Purchases | Every posted purchase invoice (97) has a journal and lines; no orphan stock movement | DATABASE-AUDIT §2 |
| Returns | 11 sales + 9 purchase returns exist; allocation and currency consistency holds | integrity queries |
| Treasury | 519 cash documents; voucher allocations never exceed the invoice and always share its currency | integrity queries |
| Inventory | 492 stock movements, all tied to real documents; 0 negative balances; valuation 522,718.21 matches GL | ACCOUNTING-AUDIT §3 |
| Manufacturing | 27 subcontract jobs exist; 0 internal production orders (never exercised in production) | data counts |
| Accounting | 1,268 posted journals, all balanced; 1 open period covering 2025-01-01…2027-03-28 | ACCOUNTING-AUDIT §1 |
| Dashboard | The document panel now resolves in one RPC with identical content to the previous 12-query path (parity proven on Production data) | PERFORMANCE-AUDIT, PROJECT-INVENTORY |

## 2. What is NOT proven (blocked, not failed)

| Area | Why blocked | What stage 3 needs |
|---|---|---|
| Create → approve → post → print/export for each document type | requires authenticated interactive session + write on Test | owner-approved Test data + browser session |
| Rejection paths (closed period, insufficient stock, duplicate, over-allocation, credit limit) | requires write on Test | same |
| Delivery/return/quote chains and their quantity caps | requires write on Test | same |
| Production: issue → receipt, accepted/rejected split to scrap `7300` | requires write on Test; Test has 0 production orders | Test data creation |
| Subcontract custody equation | requires write on Test | Test data creation |
| Payroll and fixed assets | no data in either environment; code path never exercised live | Test data creation |
| Manager.io CSV import | needs a staged real file and a write run | Test data + owner-provided sample |
| Attachments upload/delete | requires session + storage write | browser session |

## 3. Structural observations that matter for functional acceptance

1. **Draft ≠ posted is enforced at the data level**: drafts have no journal and no stock movements
   (verified by the "posted invoice has journal" complement — no non-posted document has a journal).
2. **Document numbering** has zero duplicates; sequences live in a table with no client policy
   (definer-only access), which is the correct idempotency design.
3. **Production has never run a manufacturing order** (0 rows) while the code supports it. Accepting the
   manufacturing module without a live execution would be acceptance by inspection only.
4. **VAT has never been applied** (ISSUE-012), so tax behaviour is untested in production.

## 4. Verdict for this module of the audit

`INCOMPLETE — 0 functional journeys executed end-to-end.` No functional defect is claimed, and no
functional capability is certified.
