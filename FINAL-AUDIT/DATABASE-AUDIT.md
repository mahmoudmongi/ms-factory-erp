# DATABASE AUDIT — MS Factory ERP

**Stage:** 2 · **Date:** 2026-12-27 · **Mode:** read-only catalogue + data queries on Test and Production

## 1. Structural facts (verified live)

| Item | Test | Production |
|---|---|---|
| PostgreSQL | 17.12 | 17.12 |
| `public` tables | 107 | 107 |
| RLS enabled | 107/107 | 107/107 |
| Policies | 192 | 192 |
| Triggers (non-internal) | 78 | 79 |
| `public` functions | 262 (29 SECURITY DEFINER) | 262 (29 SECURITY DEFINER) |
| `private` functions | 281 | 284 |
| Views | 11 (**7** invoker) | 11 (**11** invoker) |
| `float` / `real` / `double` columns | 0 | 0 |
| Tables granted to `anon` | 0 | 0 |
| Migration ledger rows | 473 | 470 |

## 2. Integrity checks — clean on both environments

| Check | Test | Production |
|---|---|---|
| Posted invoice without journal (sales / purchase) | 0 / 0 | 0 / 0 |
| Posted invoice without lines | 0 | 0 |
| Negative quantity or price in document lines | 0 | 0 |
| Allocation sum exceeding invoice total (> 0.01) | 0 | 0 |
| Allocation currency ≠ invoice currency | 0 | 0 |
| Stock movement referencing a missing document | 0 | 0 |
| Posted document with null/zero currency or exchange rate | 0 | 0 |
| Orphan journal lines | 0 | 0 |
| Duplicate document numbers (org + type) | 0 | 0 |
| Duplicate journal numbers (org) | 0 | 0 |
| Negative stock per (product, warehouse) | 0 | 0 |
| `inventory_valuation` rows with negative quantity | 0 of 77 | 0 of 73 |

## 3. Control surface

- Posted journals: independently recomputed — **0 unbalanced**, trial balance equal (ACCOUNTING-AUDIT §1).
- 78/79 non-internal triggers cover stock layers and audit logging (`stock_cost_layers_tg`,
  `audit_hr_change`, …).
- `document_number_sequences` and `login_rate_limits` have RLS enabled with **no policy** → deny-all to
  clients, access only through definer functions. Fail-closed, but the intent must be documented
  (ISSUE-011) and the trigger-count difference explained.

## 4. Parity findings

| ID | Finding | Severity |
|---|---|---|
| ISSUE-001 | Test: 4 views lack `security_invoker` (Production: 11/11 have it) | P2 |
| ISSUE-004 | Chart of accounts 75 rows (Test) vs 57 (Production) | P3 |
| ISSUE-014 | Ledger 473 vs 470, private functions 281 vs 284, triggers 78 vs 79 → parity unproven | P3 |
| ISSUE-011 | Two tables with RLS and zero policies | P4 |

**Assessment:** the Production schema is internally consistent and passes every integrity probe run so
far. The **Test environment is not a faithful replica** (ISSUE-001/004/007/014), which matters because
Test is the only place where write-path acceptance tests can run.
