# FINAL REMAINING TASKS — MS Factory ERP

**Status:** `NOT READY — REMAINING BLOCKERS`  
**Last verified:** 2026-12-20 03:00 +02:00

| ID | Area | State | Evidence / exact closure condition |
|---|---|---|---|
| R1 | Migration + data parity | BLOCKED / INVESTIGATION REQUIRED | Test 400 rows / 394 unique names (6 duplicates); Production 421 / 418 unique (3 duplicates). 357 normalized names shared (37 Test-only / 61 Production-only); only 1 shared name has the same version, while 356 versions differ. Branch has 426 SQL files; 12 are not recorded in either ledger, six Test entries and 36 Production entries lack a matching current source file. 356 shared names have source files. Do not edit ledgers or replay old migrations. Catalog parity is substantially aligned, but historical version mapping and data migrations remain unresolved. |
| R2 | Remaining schema parity | OPEN | Same 103 public tables, 11 views, 193 policies, 626 indexes; all 193 policies and all 11 view definitions match. Production has two additional `created_at` columns (`journals`, `stock_movements`). One historical zero-quantity `subcontract_receipt` stock-movement row is linked to MGR-PO-26, which still has no receipt row; it has no stock quantity effect. Preserve it pending source review. |
| R3 | Private SECURITY DEFINER exposure | OPEN / SECURITY REVIEW | No public SECURITY DEFINER, unsafe search_path, or anon-executable public SECURITY DEFINER found. However schema `private` has USAGE for authenticated and many private SECURITY DEFINER routines have authenticated EXECUTE (199 Test / 198 Production). Verify PostgREST exposed-schema configuration and each grant/authorization path; revoke only after dependency and runtime review. |
| R4 | Auth leaked-password protection | BLOCKED — DASHBOARD SETTING | Both Test and Production report `auth_leaked_password_protection`. Enable in Supabase Auth password-security settings after reviewing current policy; connector has no supported Auth configuration action. Re-run issue scan after change. |
| R5 | Manufacturing SQLSTATE 22023 E2E | OPEN | No matching recent rows in `public.error_logs` in last 24h, but no authenticated end-to-end browser test was possible. Run dispatch from UI with valid/invalid fixtures on Test; verify first and subsequent external stages, duplicate payloads, atomic rollback, no duplicate issue/dispatch, and no unintended stock/journal movement. Capture real SQLSTATE/detail if failure recurs. |
| R6 | UI acceptance | BLOCKED — BROWSER SESSION | Browser connector reports no originating browser context. Obtain a valid authorized browser session and execute the 18 acceptance areas in the delivery task; record user/role/branch, screenshots or run evidence, console/network failures and outcomes. |
| R7 | Production backup readiness | BLOCKED — FIVE SECRETS MISSING | One-time read-only preflight run `50562871163` confirmed all five required secrets are empty/unavailable to the workflow: `PRODUCTION_DATABASE_URL`, `B2_BUCKET`, `B2_KEY_ID`, `B2_APP_KEY`, `B2_REGION`. It exited before database/B2 access; no backup or object mutation occurred. Add the correct values to GitHub Actions secrets (never commit or paste them into chat), then rerun the preflight and verify Production ref + B2 access. Preserve QA workflow on `main`. |
| R8 | Backup execution + Restore Drill | OPEN / DEPENDS ON R7 | No backup or restore evidence. After R7, run a guarded Production backup to private B2, validate manifest SHA-256 and pg_restore TOC, then restore only into an isolated temporary target and compare critical table counts/invariants. Never restore over Production. |
| R9 | Manager ↔ ERP reconciliation | SOURCE-BASED QUANTITY ROLL-FORWARD COMPLETE / POSTING APPROVAL OPEN | User-provided Manager API export + three Excel files reconcile the missing finished goods exactly: Lacoste +480, Armani +320, Tommy +360 (1,160 units total); Manager vs ERP valuation gap EGP 94,821.94. Purchase/sales docs match ERP. Manager export has zero goods receipts/receipt lines/production-order-cost records; MGR-PO-27 also differs by 8 planned units (ERP 312 vs Manager 320). Original receipt/quality acceptance and cost documents are still required before posting any receipt, stock movement, journal or FIFO change. No adjustments made. |
| R10 | Deployment/source correlation | CLOSED | Workers Builds metadata correlates Development Worker #256 to commit `548667ef5eed90a5b265bd0019bb9877dd2a4962` on `development-next` and Test Supabase `zscquwqjcjdzswbwzvsc`. Production Worker latest version is correlated to commit `d16ef0f12190a6fd135817d11ea1f0a9893de0fa` on `main` and Production Supabase `kgnucuzqiauufyiageez`. The Production commit is confirmed to contain the old unconditional warehouse UI; PR #51 is the targeted fix. |
| R11 | Delivery closure | OPEN | After R1-R10, rerun all applicable tests on final commit and update all delivery records with verifiable evidence. |

## Closed in this audit
- [x] Latest GitHub CI run `50559454777` on commit `5d4214fe4eb5789e581faf507bf9d26b9e043d08`: build, edge-functions and db-invariants all passed.
- [x] Live Test/Production catalog comparison completed; no table-name drift; two column differences documented.
- [x] Current Supabase issue scans completed; only leaked-password protection warning currently reported.
- [x] Cloudflare Development deployment and unchanged Production deployment verified.
- [x] Manager reconciliation evidence reviewed; prohibited adjustments explicitly withheld.
- [x] Final audit and deployment documents created on `development-next`.

## Safety constraints retained
PR25/PR26 untouched; no production Worker deployment; no Supabase reset/deletion; no ledger manipulation; no financial, stock, FIFO, or settlement writes; no backup before secret verification.


## Additional verified findings — 2026-12-20

- Production 22023 root cause: first subcontract stage received a non-NULL warehouse in the PostgREST call. The database's rejection is intentional; the UI request was wrong.
- Development source now sends NULL for stage 1 and requires a valid WIP warehouse for subsequent stages. Regression contract assertions were added; wait for CI result and authenticated preview validation.
- Same-signature function bodies differ across Test/Production for 51 functions; all 11 views match. The six inspected manufacturing helpers match. This is a forward-only review task, not authorization to replay old migrations.


### Backup preflight result
- Confirmed: all five required Production backup secrets are unavailable to GitHub Actions. One-time preflight run `50562871163` failed safely before DB or B2 access. No backup or restore was performed.


### Additional schema/ledger verification
- [x] RLS policies: 193/193 identical; views: 11/11 identical; triggers: 69/69 with matching trigger definitions.
- [x] Constraint review: one-sided-positive journal-line invariant is enforced in both environments with equivalent expressions; no invalid journal lines were found.
- [ ] Duplicate same-name migration records for `enforce_positive_one_sided_journal_lines` need a supported ledger/source-version reconciliation plan. Do not delete or edit ledger rows manually.
- [x] Confirmed the single zero-quantity Production `subcontract_receipt` movement belongs to MGR-PO-26, which has no receipt row. It does not change stock quantity; preserve pending source-document review.


### Hotfix / deployment correlation
- [x] Development Worker #256 source commit and Test Supabase URL verified through Workers Builds metadata; deployed code includes first-stage NULL-warehouse behavior.
- [x] Production Worker source commit and Production Supabase URL verified; deployed source is the faulty main baseline.
- [x] Isolated PR #51 created from exact main HEAD; PR25 and PR26 remain untouched.
- [ ] Wait for PR #51 CI, merge only if all checks pass, then verify Production Worker build/deployment and perform authenticated E2E.


### Manager reconciliation evidence now available
- [x] Parsed the 2026-12-06 Manager API export and all three uploaded Excel workbooks.
- [x] Matched posted ERP purchase/sales invoices to Manager line details for Lacoste and Tommy.
- [x] Reconciled finished-goods quantity deltas exactly: Lacoste 480, Armani 320, Tommy 360; total 1,160 units.
- [x] Quantified Manager-vs-ERP inventory value gap: EGP 94,821.94.
- [ ] Obtain original production receipt/quality records and production-cost allocation. Manager API export has no goods-receipt records, receipt-line records or production-order-cost records.
- [ ] Resolve MGR-PO-27 8-unit difference (Manager completed 320 vs ERP planned 312).
- [ ] Explicit accounting approval remains required before posting the missing receipts or any valuation/GL/FIFO change.


### Final lexical catalog parity
- [x] Compared 444 same-signature function definitions using SQL lexical normalization; only six residual text differences, all reviewed and no material behavior divergence found.
- [x] 626/626 public index definitions identical.
- [x] 193/193 public RLS policies identical.
- [x] 11/11 public view definitions identical.
- [x] 69/69 trigger definitions identical.
- [x] 943 constraints each; reviewed differences in journal-line and stock-movement direction checks are semantically equivalent.
- [ ] Production-only `created_at` columns on `journals` and `stock_movements` still require decision/backport review; do not synthesize timestamps.


### Migration/data parity detail
- [x] Exact version mapping: 357 normalized names shared; only one version identical; 356 version values differ.
- [x] Test dataset size verified: 5 journals / 10 journal lines / 5 documents / 3 parties; Production: 1,230 journals / 2,816 lines / 232 documents / 38 parties.
- [x] Rolled-back dry run of Manager party-attribution migrations on Test affected zero rows; Production has 166 attributed lines. No persistent data change occurred.
- [ ] Obtain a sanitized production-like fixture or approved clone before validating/replaying Manager party-attribution data migration on Test.
- [ ] Verify PostgREST exposed-schema setting excludes `private`; current API connector cannot read this project setting.


### PR #51 validation
- [x] PR #51 all CI jobs passed: run `50563425686` (build, edge-functions, db-invariants).
- [x] PR is mergeable and targets only `main`; PR25/PR26 untouched.
- [ ] Await separate approval before merging, because merge triggers Production Worker deployment.
