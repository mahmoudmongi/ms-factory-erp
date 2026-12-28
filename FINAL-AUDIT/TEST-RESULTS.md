# TEST RESULTS — MS Factory ERP

**Stage:** 2 executed + stage 3 partially started · **Date:** 2026-12-27
Rule: a test counts only with input, expected, actual and evidence. Anything not executed is `BLOCKED`
with the reason — never reported as passing.

## 1. Executed — PASS

| ID | Test | Input / method | Expected | Actual | Evidence |
|---|---|---|---|---|---|
| DB-01 | Full migration replay + DB suites | `npm run test:db` (PGlite, all 513 migrations) | all green | **194 tests / 194 pass / 0 fail**, 339 s | `/tmp/st2_tdb.log` |
| ACC-01 | Every posted journal balances | sum per journal, both envs | 0 unbalanced | **0** | trial balance 20,328,300.93 = 20,328,300.93 (Prod), 16,963,556.43 = 16,963,556.43 (Test) |
| ACC-02 | Trial balance = journal lines total | aggregate query | equal | equal | same query |
| ACC-15 (part) | Control accounts internally consistent | GL 1200/2100/2210/3900/6400 | expected values | 2100 = −70,703.72, 6400 = 1,029.04, 2210 = −5,332.30 offset by 3900 = +5,332.30 | ACCOUNTING-AUDIT §2 |
| ACC-16 (part) | Inventory value ties to GL | `inventory_valuation` vs 1300+1310+1320+1330+1340 | tie | Production 522,718.21 vs 522,718.22 (0.01) | ACCOUNTING-AUDIT §3 |
| ACC-12 (part) | Allocations never exceed invoice | aggregate over `cash_document_allocations` | 0 rows | 0 | DATABASE-AUDIT §2 |
| ACC-13 (part) | Settlement view = posted allocations | per-invoice compare | 0 mismatches | 0 on both envs | ACCOUNTING-AUDIT §5 |
| INV-01 (part) | No negative stock from movements | per (product, warehouse) sum | 0 | 0 on both envs | DATABASE-AUDIT §2 |
| INV-04 (part) | No client writes to protected tables | grep over `src` | none | none for journals/journal_lines/stock_movements/stock_cost_layers | ARCHITECTURE-AUDIT |
| SEC-01 | `anon` cannot read business tables | `role_table_grants` | 0 tables | 0 | SECURITY-AUDIT §1 |
| SEC-02 | `anon` routine surface | `has_function_privilege` | 0 on Production | 0 (Prod) / **1 (Test)** | ISSUE-002 |
| SEC-08 | DEFINER hygiene | `proconfig` scan | no exception | **0 exceptions** | SECURITY-AUDIT §1 |
| SEC-10 (part) | Edge Function origin policy | live `Origin: https://evil.example` | foreign origin cannot read | returned allowed origin only | SECURITY-AUDIT §1 |
| SEC-11 | No secrets in bundle | grep served assets + `src` | none | none | SECURITY-AUDIT §1 |
| DB-02 | Duplicate numbering | group-by queries | 0 | 0 documents, 0 journals | DATABASE-AUDIT §2 |
| DB-03 | Structural survey | catalogue queries | baseline | 107 tables, 192 policies, 11 views, 262+281/284 functions | DATABASE-AUDIT §1 |
| PERF-03 | Document panel round trips | `EXPLAIN ANALYZE` on Production | one call ≪ previous | 121–128 ms warm (394 ms cold) vs 864–880 ms serial before | PERFORMANCE-AUDIT §1–2 |
| PERF-02 (part) | Register/settlement server time | `EXPLAIN ANALYZE` | < 400 ms | settlement 231 ms, timeline 37 ms, FIFO 33 ms | PERFORMANCE-AUDIT §1 |
| DEP-01 | Deploy guard refuses Test bundle | workflow source | guard present | verified in `production-deploy.yml` | DEPLOYMENT-AUDIT §2 |
| DEP-02 | Migrate guard requires backup | workflow source | required input | verified | DEPLOYMENT-AUDIT §2 |
| DEP-03 | Backup + isolated restore | run `52153002863` | restore evidence | SHA-256 verified 4,045,176 bytes; restore `public tables=107, organizations=1` | DEPLOYMENT-AUDIT §3 |
| DEP-04 (part) | Production bundle correctness | served chunk grep | contains new RPC | `DashboardPage-B6RtewX5.js` contains `document_detail_bundle` | DEPLOYMENT-AUDIT §3 |

## 2. Executed — FAIL (findings raised)

| ID | Test | Actual | Issue |
|---|---|---|---|
| SEC-03 | Views must enforce caller scope | Test: 4 views lack `security_invoker` | ISSUE-001 |
| SEC-02b | No `anon`-executable RPC | Test: 1 executable | ISSUE-002 |
| SEC-08b | Private schema least privilege | 226/229 executable by `authenticated`; 25/26 unguarded writers | ISSUE-003 |
| ACC-16b | Inventory value = GL | Test: 64,807.54 difference | ISSUE-007 |
| DEP-07 | `pg_cron` parity | Test lacks the watchdog job | ISSUE-005 |
| DB-04 | Schema parity | ledger 473/470, private 281/284, triggers 78/79 | ISSUE-014 |

## 3. BLOCKED (not executed — with reason)

| ID | Test | Blocker |
|---|---|---|
| ACC-03…ACC-11, ACC-14, ACC-17…ACC-20 | Posting behaviour: closed period, VAT tolerances, returns, credit limit, payroll, depreciation, budget flow | Needs **write** access on Test (create/post/cancel) → owner approval required |
| INV-02, INV-03, INV-05…INV-14 | Transfer / count / production / subcontract / quality posting paths | Same (write on Test); Test also has 0 production orders |
| SEC-04…SEC-07, SEC-13 | Branch isolation and narrow-role denial | Only one user exists per environment (`super_admin`); creating a narrow test user is a write |
| FUN-01…FUN-15 | End-to-end UI journeys (create → post → print/export) | Requires interactive authenticated browser session + Test write data |
| ERR-01…ERR-08 | Edge cases (double submit, network drop, 0.01, concurrency) | Requires write access and, for some, fault injection |
| UX-01…UX-06 | 390/902/1440 px, dark mode, i18n, ARIA, contrast, print A4 | Requires interactive browser; no authenticated session available in this runtime yet |
| PERF-01, PERF-04, PERF-05 | Dashboard cold/warm, full-history reports, bundle weight regression | Partially measured; the rest needs the browser and log mining |
| DEP-05, DEP-06 | `check:env-isolation` execution, secrets inventory | Local env file creation and secret inspection are write/permission actions |

## 4. Gate results recorded in this stage

| Gate | Result |
|---|---|
| `npm run test:db` | **194/194 pass** |
| `npm run typecheck` | pass (run during the same session, exit 0) |
| `npm run check:all` | pass (74→80 contract scripts, exit 0) |
| `npm run build` | pass (exit 0) |
| Deno check of the 2 Edge Functions | not re-run in this stage (CI covers it) |

## 5. Honest statement

The audited surface that can be checked **without writing** is clean: ledger balance, integrity
constraints, settlement consistency, stock non-negativity, privilege hygiene on Production, backup and
restore. Everything that requires a **write** — which is where ERP defects usually live — remains
unproven and is listed as `BLOCKED` above, not as passing.

---

## 6. Added 2026-12-27 (after owner approval: live session on Test + party-balance review)

### 6.1 Live UI session (Test, real login `mahmoud.mongy`, role `super_admin`)

| ID | Test | Expected | Actual | Verdict |
|---|---|---|---|---|
| UI-01 | Login through `username-login` with a real user | dashboard loads | loaded; 17 KPI cards, 8 recent documents, correct currency | PASS |
| UI-02 | Dashboard KPI values render (not blank) | numbers visible | sales 2,600,542.7 · purchases 2,321,046.2 · inventory 462,046.1 · receivable 48,285 · payable 154,510.1 | PASS |
| UI-03 | Open a document from the dashboard (new single-call bundle) | panel with header/lines/party/warehouse/settlement | opened: party «مصنع Hook · M-Ff37», warehouse «مخزن الخامات», 1 line, total 500.02, buttons تعديل/فتح في السجل/طباعة/مشاركة | PASS (functionality) |
| UI-04 | Row total vs remaining must agree | total ≥ remaining | **FAIL**: purchase invoice 101 shows total 500.05 / remaining 3,125.02 → ISSUE-018 (Test data + UI mixing two sources) | FAIL |
| UI-05 | Arabic RTL rendering at desktop width | no overlap, values right-aligned with currency suffix | correct | PASS |

### 6.2 Party-balance review (requested by the owner)

| ID | Test | Expected | Actual | Verdict |
|---|---|---|---|---|
| ACC-22 | Fully paid invoice ⇒ party balance ≈ 0 | ≈ 0 | **FAIL** on Production: علي الصعيدي balance 6,720 vs outstanding 0; رمضان ابو المجد 6,720 vs 700 | FAIL → ISSUE-016 (P1) |
| ACC-23 | No duplicate adjustment journal per edit | one ADJ per edit | **FAIL**: MGR-SI-147 has two ADJ journals → GL 1200 overstated by 6,700 | FAIL → ISSUE-016 |
| ACC-24 | Reversal/adjustment journals carry the same `party_id` | same | **FAIL**: reversals/ADJs have `party_id` null while originals have it | FAIL → ISSUE-016 |
| ACC-25 | Party balance vs settlement across all parties | agree | 10 parties differ (80.00 … 161,330.00) | FAIL → ISSUE-017 (P2) |
| ACC-26 | Settlement total vs document total (Production) | equal | **252 invoices, 0 differences** | PASS |
| ACC-27 | Settlement total vs document total (Test) | equal | 17 invoices differ, total 7,075.21 | FAIL (Test only) → ISSUE-018 |

### 6.3 Honest note

The live session proved that login, dashboard, KPI rendering, the new document bundle and RTL layout all
work with real data. It also produced the first **proven P1 on production data**, which is exactly what
this audit is for. No data was modified at any point.

### 6.4 Post-fix verification (ISSUE-016 closed)

| ID | Test | Expected | Actual | Verdict |
|---|---|---|---|---|
| ACC-22b | علي الصعيدي balance after repair | 0.00 | 0.00 | PASS |
| ACC-22c | رمضان ابو المجد balance after repair | 700.00 | 700.00 | PASS |
| ACC-23b | GL 1200 total after repair | unchanged (130,739.00) | 130,739.00 | PASS |
| ACC-24b | Reversal/replacement lines carry the party | yes | sales + purchase functions verified live | PASS |
| DB-195 | `npm run test:db` | all pass | 195/195 | PASS |
| CHK-74 | `npm run check:all` + `npm run typecheck` | pass | pass | PASS |
