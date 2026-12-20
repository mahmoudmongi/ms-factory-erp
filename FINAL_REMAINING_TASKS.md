# FINAL REMAINING TASKS — MS Factory ERP

**Status:** `NOT READY — REMAINING BLOCKERS`  
**Last verified:** 2026-12-20 03:00 +02:00

| ID | Area | State | Evidence / exact closure condition |
|---|---|---|---|
| R1 | Migration + data parity | BLOCKED / INVESTIGATION REQUIRED | Test 400 rows / 394 unique names (6 duplicates); Production 421 / 418 unique (3 duplicates). 357 normalized names shared (37 Test-only / 61 Production-only); only 1 shared name has the same version, while 356 versions differ. Branch has 426 SQL files; 12 are not recorded in either ledger, six Test entries and 36 Production entries lack a matching current source file. 356 shared names have source files. Do not edit ledgers or replay old migrations. Catalog parity is substantially aligned, but historical version mapping and data migrations remain unresolved. |
| R2 | Remaining schema parity | OPEN | Same 103 public tables, 11 views, 193 policies, 626 indexes; all 193 policies and all 11 view definitions match. Production has two additional `created_at` columns (`journals`, `stock_movements`). One historical zero-quantity `subcontract_receipt` stock-movement row is linked to MGR-PO-26, which still has no receipt row; it has no stock quantity effect. Preserve it pending source review. |
| R3 | Private SECURITY DEFINER exposure | OPEN / SECURITY REVIEW | No public SECURITY DEFINER, unsafe search_path, or anon-executable public SECURITY DEFINER found. However schema `private` has USAGE for authenticated and many private SECURITY DEFINER routines have authenticated EXECUTE (199 Test / 198 Production). Verify PostgREST exposed-schema configuration and each grant/authorization path; revoke only after dependency and runtime review. |
| R4 | Auth leaked-password protection | BLOCKED — DASHBOARD SETTING | Both Test and Production report `auth_leaked_password_protection`. Enable in Supabase Auth password-security settings after reviewing current policy; connector has no supported Auth configuration action. Re-run issue scan after change. |
| R5 | Manufacturing SQLSTATE 22023 E2E | BACKEND VERIFIED — UI RETEST OPEN | Live QA/Test transactions verified insufficient-stock rejection, valid material issue, duplicate prevention, rejection of external dispatch before material issue, first-stage non-NULL warehouse rejection with 22023 and no state mutation, and successful first-stage dispatch with NULL. A synthetic stage-2 test also rejected NULL warehouse and succeeded with a branch-valid WIP warehouse after an accepted prior-stage receipt. All fixtures rolled back; post-rollback checks found no residual rows. CI run 50562862440 passed 114/114 DB invariants. The remaining check is authenticated UI retest after refresh; Development Worker #256 contains the fix, Production still awaits PR #51 approval/deployment. |
| R6 | UI acceptance | BLOCKED — INTERACTIVE BROWSER CONTROL | A read-only authenticated browser context was available, but no click/refresh/Network/Console control action was available. Development UI snapshot showed zero warehouses/loading while an authenticated SQL role query returned six visible Test warehouses. Production dashboard snapshot showed stock value EGP 428,719.7 and zero production-receipt value. The 18 UI acceptance areas still require an interactive authorized browser session and recorded outcomes. |
| R7 | Production backup readiness | BLOCKED — FIVE SECRETS MISSING | One-time read-only preflight run `50562871163` confirmed all five required secrets are empty/unavailable to the workflow: `PRODUCTION_DATABASE_URL`, `B2_BUCKET`, `B2_KEY_ID`, `B2_APP_KEY`, `B2_REGION`. It exited before database/B2 access; no backup or object mutation occurred. Add the correct values to GitHub Actions secrets (never commit or paste them into chat), then rerun the preflight and verify Production ref + B2 access. Preserve QA workflow on `main`. |
| R8 | Backup execution + Restore Drill | OPEN / DEPENDS ON R7 | No backup or restore evidence. After R7, run a guarded Production backup to private B2, validate manifest SHA-256 and pg_restore TOC, then restore only into an isolated temporary target and compare critical table counts/invariants. Never restore over Production. |
| R9 | Manager ↔ ERP reconciliation | SOURCE-BASED QUANTITY ROLL-FORWARD COMPLETE / POSTING APPROVAL OPEN | Manager API + three Excel files reconcile Lacoste +480, Armani +320, Tommy +360 (1,160 units) and EGP 94,821.94 snapshot value gap. MGR-PO-27 has an 8-unit plan conflict (ERP 312 vs Manager 320). MGR-PO-26's original EGP 29,877.408 receipt journal MF-D073B12D405147 was reversed by posted journal MF-62C2AC2137E74F (reversal_of points to original; description says goods never received and 480 receipt reversed to zero). The pair nets to zero; no receipt row exists. Material issues plus EGP 225 freight leave EGP 30,102.408 in WIP. Manager API Lacoste totalCost exceeds Excel by EGP 144,050 (=335×430) and invoice 138 costOfSales is zero. No inventory, journal or FIFO adjustment is authorized. |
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
- [x] PR #51 latest CI run 50563425686 passed all three jobs. [ ] Await separate Production approval before merge; no Production Worker deployment is authorized in this task.


### Manager reconciliation evidence now available
- [x] Parsed the 2026-12-06 Manager API export and all three uploaded Excel workbooks.
- [x] Matched posted ERP purchase/sales invoices to Manager line details for Lacoste and Tommy.
- [x] Reconciled Manager-vs-ERP snapshot deltas: Lacoste 480, Armani 320, Tommy 360; total 1,160 units (MGR-PO-26's 480 is explicitly reversed as never received).
- [x] Quantified Manager-vs-ERP inventory value gap: EGP 94,821.94.
- [ ] Obtain original production receipt/quality records and production-cost allocation. Manager API export has no goods-receipt records, receipt-line records or production-order-cost records.
- [ ] Resolve MGR-PO-27 8-unit difference (Manager completed 320 vs ERP planned 312).
- [ ] Explicit accounting approval remains required before considering any receipts or any valuation/GL/FIFO change.


### Final lexical catalog parity
- [x] Compared 444 same-signature function definitions using SQL lexical normalization; only six residual text differences, all reviewed and no material behavior divergence found.
- [x] 626/626 public index definitions identical.
- [x] 193/193 public RLS policies identical.
- [x] 11/11 public view definitions identical.
- [x] 68/68 public user trigger definitions identical.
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


### Live QA/Test transactional checks — 2026-12-20
- [x] Material issue: insufficient stock rejected atomically; valid issue succeeded; duplicate issue rejected.
- [x] External dispatch before material issue rejected; first-stage non-NULL warehouse rejected with SQLSTATE 22023 and no mutation; first-stage NULL warehouse succeeded with one send transaction and one custody row.
- [x] Expense voucher valid allocation succeeded; mismatched allocation total rejected.
- [x] Balanced manual journal posted; unbalanced journal remained draft after posting rejection.
- [x] Blank reason rejected by invoice, trade-document, purchase-return and sales-return edit RPCs.
- [x] All fixtures rolled back. Verified no test vouchers, journals, stock movements, operation-send or custody rows remained; financial period closed and operation sent quantity returned to zero.
- [x] CI run 50562862440: build, Edge Functions and DB invariants passed; DB invariant suite 114/114.
- [ ] Authenticated UI retest remains open because the available browser context is read-only.

### MGR-PO-26 reversal-chain clarification
- [x] Verified the original receipt journal was reversed by MF-62C2AC2137E74F; both journals net to zero. The zero-quantity stock movement is historical only, not a receipt.
- [x] Reconciled WIP EGP 30,102.408 to EGP 29,877.408 material issues plus EGP 225 freight. No second reversal or receipt is appropriate.

### Tooling gap
- [ ] No standalone lint command is configured in package.json; TypeScript checking is included in the successful build, but lint remains unexecuted/unconfigured.


### MGR-PO-26/27/28 final interpretation
- [x] Verified MGR-PO-26 original receipt journal `MF-D073B12D405147` and posted reversal `MF-62C2AC2137E74F`; reversal explicitly records goods were never received. The zero-quantity movement is historical only.
- [x] Verified MGR-PO-26 WIP balance EGP 30,102.408 = two material issues EGP 29,877.408 + freight EGP 225; original receipt/reversal nets to zero.
- [x] MGR-PO-27 and MGR-PO-28 have no ERP receipt rows, stock movements, costs or related journals. Manager Complete status alone is not receipt/quality acceptance evidence.
- [ ] Obtain current post-2026-12-15 Manager snapshot and signed receiving/quality records for MGR-PO-27/28. Keep MGR-PO-26 at zero received unless new documentary evidence supersedes the explicit reversal.
- [ ] Review main Production branch GL/FIFO differences (1300 −EGP 70.6516, 1320 +EGP 32,881.7818) with accounting; do not rebuild FIFO or post adjustments.


- [x] Subsequent-stage live QA extension: missing warehouse rejected with 22023; valid accepted prior-stage output plus branch-valid WIP warehouse allowed stage-2 dispatch; all synthetic rows rolled back and verified absent.

- [x] Identified 15 posted account-1320 journals without stock movements (net credit EGP 66,751.7227), including FIFO restatement/cutover and MGR-PO-26 corrections. Reconcile their support before any GL/FIFO change.


### Test transactional QA evidence
- [x] First subcontract stage direct dispatch with NULL warehouse succeeded in Test transaction.
- [x] Later stage without warehouse rejected SQLSTATE 22023; later stage with branch-valid warehouse succeeded.
- [x] Exactly one send transaction and one custody dispatch were created in the test transaction; rollback completed.
- [x] Post-test live counts confirm no residue: 5 journals, 10 journal lines, 5 documents, 1 cash document, 1 existing draft job, 0 receipts, 0 stock movements, 0 job costs.
- [x] Expense-voucher account validation, manual-journal balancing, and mandatory edit-reason RPC checks passed in rolled-back Test transactions.
- [ ] Interactive UI acceptance remains blocked because browser connector is read-only.


- [x] Production account-1320 review identified 15 posted Main-branch journals without linked stock movements, net credit EGP 66,751.7227. Major entries include FIFO-RESTATE-2026, FIFO-CUT-PHANTOM, MGR-PO-26 reversal, Lacoste invoice-138 COGS correction and ADJREC09. This remains a source-document/approval review item; no physical movement or journal change is authorized.


### R12 | Historical FIFO cutover / GL reconciliation | OPEN — ACCOUNTING REVIEW
- [x] Read-only comparison found 0 quantity mismatches across 76 product/warehouse combinations.
- [x] 12 combinations have value differences > EGP 0.01; aggregate FIFO-layer minus movement-derived value EGP 4,313.981513.
- [x] Tommy sales movements were created 2026-12-11 before the 2026-12-13 FIFO cutover and carry pre-cutover blended weighted-average cost; current FIFO layer is 14@515 = EGP 7,210 vs movement-derived residual EGP 5,405.7554.
- [x] Test and Production `fifo_unit_cost` and `post_sales_invoice_impl` definitions are identical; current FIFO code path is aligned.
- [ ] Reconcile the remaining main-branch GL/FIFO differences (1300 −EGP 70.6516; 1320 +EGP 32,881.7818) against FIFO restatement and 15 journal-only account-1320 postings. No FIFO rebuild function exists in Production DB; do not reprice historical movements or post COGS/GL adjustments without source evidence and explicit accounting approval.
- [ ] Define/test policy for future backdated invoices; `fifo_unit_cost` has no as-of date parameter, so backdated sales that exceed stock available on document date need chronological replay or a guard.
