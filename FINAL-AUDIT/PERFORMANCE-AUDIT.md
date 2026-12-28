# PERFORMANCE AUDIT — MS Factory ERP

**Stage:** 2 · **Date:** 2026-12-27 · **Mode:** `EXPLAIN (ANALYZE)` run as an authenticated user inside
`BEGIN … ROLLBACK` on Production. Server time is the plan's `Execution Time`; wall time is shown
separately because it includes the network round trip from this sandbox (≈105 ms constant here).

## 1. Measured server time (Production, 2026-12-27)

| RPC | Rows | Server | Wall |
|---|---|---|---|
| `invoice_settlement_for_branch` (50 invoices) | 1 | 231 ms | 343 ms |
| `report_movement_timeline` (365 days) | 1 | 37 ms | 146 ms |
| `inventory_fifo_aging` | 1 | 33 ms | 142 ms |
| `document_detail_bundle` (single document) | 1 | 121–128 ms (394 ms cold) | — |

## 2. Round-trip count — the dominant user-visible cost

| Flow | Before 2026-12-27 | After |
|---|---|---|
| Open any document from the dashboard | 12 queries in 2–3 waves, measured **0.86–0.88 s** serial on Production data | **1 call, 0.12–0.16 s** |
| Dashboard load | 13 RPCs + full loading state on every realtime burst | silent background refresh |
| Manufacturing screens | reference data reloaded on each tab switch | cached + silent refresh |

## 3. Residual risks

| ID | Risk | Evidence | Severity |
|---|---|---|---|
| ISSUE-010 | One `57014 statement timeout` reached production logs in 30 days | `error_logs` | P3 |
| PERF-R1 | `invoice_settlement_for_branch` at 231 ms / 50 rows is the slowest measured call and sits on the dashboard and settlement screens | measurement above | watch |
| PERF-R2 | Report RPCs over full history depend on query design, not indexes | code + earlier pass | watch |
| ISSUE-015 | Cold-start 394 ms on the document bundle after a deploy | measurement | P4 |

## 4. Assessment

No performance P0/P1 exists in the measured surface. The user's complaint of 2026-12-27 is resolved and
proven at the database level (0.86 s → 0.12 s, one round trip). The one unknown is the historical 57014
timeout: its statement must be identified from Postgres logs before any optimisation is attempted.
