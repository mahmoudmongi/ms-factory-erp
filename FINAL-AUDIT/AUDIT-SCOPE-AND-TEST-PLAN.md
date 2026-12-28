# AUDIT SCOPE & TEST PLAN — MS Factory ERP

**Companion to:** `PROJECT-INVENTORY.md` (stage 1)
**Rule:** a test counts only when its input, expected result, actual result and evidence are recorded.
Tests that cannot be executed are listed as `BLOCKED` with the reason — never as passed.

---

## A. Review scope (stage 2)

| # | Audit | Primary artefacts | Method |
|---|---|---|---|
| A1 | Architecture | `src/App.tsx`, `src/lib/*`, `supabase/migrations/`, `docs/ARCHITECTURE.md` | Static read, dependency/ownership mapping, drift check repo ↔ live |
| A2 | Code quality | `src/**` (95 files), `scripts/check-*.mjs` | Read + `typecheck` + static smells (duplicate logic, dead code, error swallowing) |
| A3 | Functional | 15 pages, 140 RPCs | Live execution on Test as real roles; DB asserts |
| A4 | Accounting | journals, settlement, VAT, COGS, FIFO, periods, reports | Arithmetic re-computation from raw rows, independent of app code |
| A5 | Database | 107 tables, 192 policies, 11 views, 543 functions | Catalogue queries, constraint/trigger review, RLS matrix |
| A6 | Security | auth, 3 authorization layers, anon surface, DEFINER helpers, Edge Functions | Privilege probes as `anon`/`authenticated`/narrow role |
| A7 | UI/UX | 15 pages + 18 components, RTL, dark mode, 390/902/1440 px | Browser walkthrough + screenshot evidence + contrast/ARIA checks |
| A8 | Performance | dashboard, document panel, registers, reports | `EXPLAIN (ANALYZE)` as the real role, RPC timing table, bundle weights |
| A9 | Integration | Auth, Realtime, Edge Functions, Workers, Excel/CSV, Manager import, PDF/WA | End-to-end paths + failure injection |
| A10 | Error handling | Every write RPC | Rejection cases: permission, closed period, over-qty, over-allocation, duplicate, credit limit, 0.01 |
| A11 | Deployment/Backup | 25 workflows, wrangler configs, B2 backup, restore drill | Workflow read + run-result inspection + restore evidence |

## B. Environment policy for testing

| Environment | Allowed |
|---|---|
| `npm run test:db` (PGlite, throwaway) | Full write tests, destructive scenarios |
| Test (`kgnucuzqiauufyiageez`) | Create/post/cancel test documents; data is reset-able via `test-reset-defaults.yml` |
| Production (`zscquwqjcjdzswbwzvsc`) | **Read-only SQL only** (`BEGIN … ROLLBACK`), plus read-only UI walkthrough |

Any test that would write to Production is `BLOCKED-BY-POLICY` and reported as such.

---

## C. Test plan

### C1 — Accounting core (highest risk first)

| ID | Test | Input | Expected | Method |
|---|---|---|---|---|
| ACC-01 | Every posted journal balances | all posted journals, both envs | debit = credit per journal, delta = 0.00 | SQL aggregate (done in stage 1: 0 unbalanced) |
| ACC-02 | Trial balance equals sum of journal lines | posted rows | equal to the cent | SQL |
| ACC-03 | Posting blocked without an open period | post with date outside any open period | error, no rows written | Test RPC call |
| ACC-04 | Posting blocked for exactly-one-open-period rule | create a second overlapping open period on Test, then post | rejection with clear message | Test RPC call + rollback |
| ACC-05 | Posted journal immutability | `update/delete` a posted journal and a posted journal line | denied (RLS/privilege/trigger) | SQL as authenticated |
| ACC-06 | Reversal produces an exact mirror | reverse a posted invoice journal | equal and opposite lines, both posted, original untouched | Test RPC call |
| ACC-07 | Sales invoice posting arithmetic | 2 lines + 14 % VAT + header discount | computed total = lines + tax − discount, journal debits/credits and COGS consistent | Test RPC + independent recompute |
| ACC-08 | 0.01 tolerance | invoice whose total differs from lines+tax by 0.01 and by 0.02 | 0.01 accepted, 0.02 → `needs_review`, never auto-balanced | Test RPC call |
| ACC-09 | Purchase invoice posting + additional cost | freight + additional cost lines | cost capitalised into stock value, AP correct | Test RPC + valuation check |
| ACC-10 | Sales return | return 2 of 5 units | stock +qty, revenue reversed, COGS reversed, AR reduced | Test RPC + SQL asserts |
| ACC-11 | Purchase return | return 1 of 3 units | stock −qty, AP reduced, valuation layer reduced | Test RPC + SQL asserts |
| ACC-12 | Settlement allocation limits | allocate > outstanding, > voucher, wrong party, wrong currency | each rejected | Test RPC calls |
| ACC-13 | Manual settlement pool is branch-scoped | two branches, one party | pool not shared across branches | Test RPC + SQL |
| ACC-14 | Credit limit enforcement | customer at limit, sell above | blocked at posting | Test RPC call |
| ACC-15 | Party balances vs GL control accounts | 1200 / 2100 recomputed from journals vs `party_balances()` | equal on Production (read-only) and Test | SQL + RPC compare |
| ACC-16 | Financial statements internal consistency | income statement, balance sheet, cash flow | assets − liabilities = equity; net income ties to P&L accounts; cash flow ties to cash accounts | SQL recompute |
| ACC-17 | COGS = FIFO layer consumption | sales of a batch with known cost layers | COGS equals layers consumed, no negative layers | SQL |
| ACC-18 | Payroll posting | one payroll period with 2 employees | journal balanced, expense/payable accounts correct, disbursement settles the payable | Test RPC + SQL |
| ACC-19 | Fixed-asset depreciation batch | asset with 12-month life | monthly depreciation posts and accumulates correctly | Test RPC + SQL |
| ACC-20 | Budget close/approve flow | create → approve → close → revision | statuses and permissions behave; closed budget immutable | Test RPC calls |

### C2 — Inventory & manufacturing

| ID | Test | Input | Expected | Method |
|---|---|---|---|---|
| INV-01 | Balance derived from movements only | any product/warehouse | no balance column written anywhere; `stock_movements` sum = reported balance | SQL + code read |
| INV-02 | Transfer posts two movements atomically | 10 units A→B | one outbound + one inbound, same transaction, quantities equal | Test RPC + SQL |
| INV-03 | Count posts one adjustment | book 10, counted 8 | one `stock_count_adjustment` of −2, no overwrite | Test RPC + SQL |
| INV-04 | Direct write to `stock_movements` denied | insert/update/delete as authenticated | denied | SQL |
| INV-05 | Base-unit conversion | sell 3 dozens of a product with factor 12 | 36 base units moved, price per unit consistent | Test RPC + SQL |
| INV-06 | Variant vs duplicate product | existing size/colour variants | sale hits the variant, not a duplicated product | Test RPC + SQL |
| INV-07 | FIFO valuation after mixed receipts | two receipts at different costs | valuation = FIFO of remaining layers | SQL |
| INV-08 | Negative stock prevention | sell more than on hand | rejected (or documented policy) | Test RPC |
| INV-09 | Production order: issue → receipt | issue materials, receive accepted + rejected | WIP 1310, FG receipt, rejected to scrap 7300, costs balanced | Test RPC + SQL |
| INV-10 | Partial production receipt | receive 40 % then 60 % | each batch has its own movement and journal, no double count | Test RPC + SQL |
| INV-11 | Subcontract custody equation | dispatch → consume → return → waste | sent = consumed + returned + waste + remaining custody | Test RPC + SQL |
| INV-12 | First subcontract stage has no warehouse | stage 1 dispatch with a warehouse id | rejected with the documented guard | Test RPC |
| INV-13 | Custody ledger separate from stock | any subcontract movement | no `stock_movements` row unless a defined posting point | SQL |
| INV-14 | Quality inspection → disposition | inspect a receipt, defect + rework | disposition recorded, rework materials posted, no stock leak | Test RPC + SQL |

### C3 — Security & authorization

| ID | Test | Input | Expected | Method |
|---|---|---|---|---|
| SEC-01 | `anon` cannot read business tables | `anon` select on 107 tables | 0 rows / permission denied | SQL as `anon` |
| SEC-02 | `anon` cannot execute routines | all functions | only the documented public surface (currently 1 on Test, 0 on Production) | SQL as `anon` |
| SEC-03 | Views enforce caller scope | read the 11 views as a narrow role | only that role's branch data | SQL |
| SEC-04 | Branch isolation | user of branch A queries branch B ids | empty, no error leakage | SQL + UI |
| SEC-05 | Module access read vs write | `read` user attempts a write RPC | denied server-side (not just hidden button) | SQL/RPC as that user |
| SEC-06 | Action-level permissions | `save_user_action_permissions` matrix | stored policy actually blocks the action | RPC + SQL |
| SEC-07 | Role escalation impossible from client | update `user_roles` / `profiles` directly | denied | SQL as authenticated |
| SEC-08 | SECURITY DEFINER hygiene | all 29 public + `private` definers | explicit `search_path`, not executable by `anon`, checks permission or self-gates | catalogue query + code read |
| SEC-09 | Login throttling | repeated failed logins | rate limit triggers per `login_rate_limits` | Edge Function + SQL |
| SEC-10 | Edge Function origin policy | call `username-login` from a foreign origin | rejected when `APP_ORIGIN` is set | HTTP probe |
| SEC-11 | No secrets in bundle | served JS | no service-role key, no secret literals | grep served assets |
| SEC-12 | PII anonymization | run anonymization path on Test | identifiers replaced, business totals unchanged | Test RPC + SQL |
| SEC-13 | Rate-limit + audit log | failed and successful privileged actions | `audit_log` entries present | SQL |

### C4 — Functional (per module, end-to-end)

| ID | Test | Expected |
|---|---|---|
| FUN-01 | Sales: create draft → edit → post → print/export | no stock/journal before post; after post both; totals identical in screen, PDF and Excel |
| FUN-02 | Sales delivery → invoice chain | delivered qty capped by order qty; invoice picks delivered lines |
| FUN-03 | Quotation → invoice conversion | one-time conversion, no duplicate documents |
| FUN-04 | Purchase: draft → receive → invoice | received qty ≤ ordered; invoice cost reflects receipt |
| FUN-05 | Purchase invoice with additional cost + freight | allocations applied to lines, total = invoice total |
| FUN-06 | Returns from register | only posted invoices offer returnable qty, capped correctly |
| FUN-07 | Treasury: expense voucher, receipt, multi-tender, transfer | allocations ≤ amounts; bank/cash balances move consistently |
| FUN-08 | Bank reconciliation | statement lines match, completed reconciliation locks |
| FUN-09 | Document numbering | sequence per type/branch, no duplicates under retry |
| FUN-10 | Dashboard: cards, recent documents, drilldowns | numbers match the registers they drill into |
| FUN-11 | Document panel (new bundle) | header, lines, party, settlement, warehouses, related docs all correct |
| FUN-12 | HR: attendance, penalties, leave, advances, payroll | balances and postings correct; payroll journal ties to items |
| FUN-13 | Settings: users, permissions, branches, error logs | changes take effect on next request, not only after reload |
| FUN-14 | Manager.io import (CSV intake) | batch stages/commits idempotently, `needs_review` for mismatches |
| FUN-15 | Attachments | upload/finalize/delete obey permissions and document scope |

### C5 — Error handling & edge cases

| ID | Test | Expected |
|---|---|---|
| ERR-01 | Empty / zero / negative quantities and prices | explicit validation messages, no partial writes |
| ERR-02 | Multi-currency invoice + payment in another currency | exchange rate stored on source, base values consistent |
| ERR-03 | Duplicate submission (double click / retry) | idempotent or rejected, never two postings |
| ERR-04 | Network interruption mid-post | transaction rolls back fully; no orphan journal/movement |
| ERR-05 | Closed period rejection message | actionable, no internal details leaked |
| ERR-06 | Reference to a deleted/inactive product or party | blocked with a clear message |
| ERR-07 | Large list (paging) | `fetchAllRows`/chunked fetch, no PostgREST row-cap truncation |
| ERR-08 | Realtime burst | hidden pages do not fire requests (regression of the 2026-12-27 fix) |

### C6 — UI/UX & accessibility

| ID | Test | Expected |
|---|---|---|
| UX-01 | 390 / 902 / 1440 px, RTL + LTR | no overlap, tables readable, totals pinned, safe-area respected |
| UX-02 | Dark mode on every surface | all new surfaces styled, no unreadable text |
| UX-03 | Arabic/English completeness | every key present in both dictionaries, no raw keys shown |
| UX-04 | Keyboard + focus + ARIA on modals, pickers, dialogs | traps, labels, escape behaviour |
| UX-05 | Contrast (WCAG AA) on text and semantic buttons | thresholds met |
| UX-06 | Print/PDF of each document type | A4, totals, no clipped tables |

### C7 — Performance

| ID | Test | Expected |
|---|---|---|
| PERF-01 | Dashboard cold/warm as the real role | server time budget documented; no N+1 per row |
| PERF-02 | Registers (invoice/return/voucher) paging | < 400 ms server time per page |
| PERF-03 | Document panel | one round trip (bundle), < 200 ms server |
| PERF-04 | Reports with date range over full history | completes without statement timeout (57014 seen once in production logs) |
| PERF-05 | Bundle weight and first load | documented per chunk, no regression vs. last release |

### C8 — Deployment & backup

| ID | Test | Expected |
|---|---|---|
| DEP-01 | `production-deploy.yml` refuses a Test-referencing bundle | guard works |
| DEP-02 | `production-migrate.yml` refuses to run without a backup run id | guard works |
| DEP-03 | Backup uploads to B2 and restores into an isolated PostgreSQL | restore evidence, row counts compared |
| DEP-04 | Rollback path documented and executable | Workers version rollback + migration rollback plan |
| DEP-05 | `check:env-isolation` blocks a non-Test local config | guard works |
| DEP-06 | Secrets: no secret in repo, correct scopes | grep + workflow inspection |
| DEP-07 | `pg_cron` jobs present in both environments | parity (currently a gap: watchdog only on Production) |

---

## D. Execution order (highest risk first)

1. **C1 accounting** (ACC-01…ACC-20) — money correctness first.
2. **C2 inventory/manufacturing** (INV-01…INV-14).
3. **C3 security** (SEC-01…SEC-13).
4. **C4 functional** per module, following real user journeys.
5. **C5 error handling**, then **C7 performance**.
6. **C6 UI/UX** (needs browser interaction).
7. **C8 deployment/backup**.

## E. Evidence standard per test

Each executed test records: test id, environment, exact input, expected, actual, timestamp, and one of
`PASS` / `FAIL` / `BLOCKED (reason)`. Screenshots for UI, raw SQL output for data, workflow run ids for
deployment. Failures become numbered issues in `BUGS-AND-ISSUES.md` with severity P0–P4.

## F. Known prerequisites / blockers to resolve before full execution

| Blocker | Impact | Proposed handling |
|---|---|---|
| Test environment carries 4 views without `security_invoker` and 1 `anon`-executable routine | Test is not a faithful security replica of Production | Report as an issue; recommend fixing Test so security tests are meaningful |
| No authenticated interactive browser automation available yet in this runtime | UI/UX and end-to-end click-through cannot be fully exercised | Attempt a real browser session; otherwise mark UI tests `BLOCKED` with the read-only evidence collected |
| Production writes forbidden | Cannot prove posting behaviour on Production data | Prove on Test + PGlite; on Production only read-only arithmetic |
| Test data volume small (232 documents, 0 production orders) | Manufacturing flows have no real dataset | Create-purpose test data on Test (reversible via `test-reset-defaults.yml`) |
| `notification` of owner decisions needed for historical Manager figures | Cannot close some accounting reviews alone | Deliver arithmetic evidence + explicit open questions |
