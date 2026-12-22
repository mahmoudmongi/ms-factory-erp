# FINAL DEPLOYMENT REPORT — MS Factory ERP

> **سجل تاريخي — لا يمثل الحالة الحالية.** الحالة الحالية في `docs/FINAL_DELIVERY_REVIEW_2026-12-21.md` و`docs/UAT_2026-12-21.md` و`PROJECT_LOG.md` و`README.md`.


**As of:** 2026-12-20 09:40 +02:00  
**Overall:** `NOT READY — REMAINING BLOCKERS`

| Component | Live state | Evidence |
|---|---|---|
| GitHub repository | `mahmoudmongi/ms-factory-erp` | Cloud API read |
| Work branch | `development-next` | HEAD `dafdadeac4d3649e1a11923178c0a1508166b5e3` |
| Latest CI | PASS | Run `50565258120`; build, edge-functions, db-invariants all completed success |
| Open PR | PR #26 open, draft, non-mergeable | Left untouched; PR25/PR26 protected by task constraints |
| Supabase Test | Active/readable; 400 migrations | Project `zscquwqjcjdzswbwzvsc`; no migration applied in this session |
| Supabase Production | Active/readable; 421 migrations | Project `kgnucuzqiauufyiageez`; read-only in this session |
| Cloudflare Development | Deployed | Worker `ms-factory-erp-dev`; deployment #256; version `c23c622c-949a-490a-8897-f5f814625415`; 2026-12-20 00:24:44 UTC |
| Cloudflare Production | Unchanged | Worker `ms-factory-erp`; latest observed deployment 2026-12-19 20:21:43 UTC |
| Production backup | Not verified / not run | Workflow is on development-next; default main still has QA workflow; Actions secret metadata unavailable |
| Restore Drill | Not run | Requires verified backup and isolated restore target |
| UI acceptance | Not run | Browser connection lacks originating browser context |
| Manager reconciliation | Evidence documented; unresolved | Requires original receipts, costs, valuation/COGS evidence; no adjustments authorized |

## Supabase catalog snapshot

- Test: 400 migration entries.
- Production: 421 migration entries.
- Normalized shared migration names: 357; Test-only 37; Production-only 61.
- Both: 103 public tables, 11 public views, 193 public RLS policies, 626 public indexes.
- Production-only columns: `journals.created_at`, `stock_movements.created_at`.
- Current issue scan: `auth_leaked_password_protection` warning remains in each project; owner accepted it as a non-blocking paid-plan limitation on 2026-12-21. Production Critical query returned no findings.
- No DDL, migration, test fixture write, or business-data change was executed in this session.

## Workflow and environment safety

- `main` retains `Database Backup (QA)`; do not overwrite it.
- `development-next` contains `Database Backup (Production)` and pins expected Supabase ref to Production.
- Do not trigger backup until secret names are verified and workflow behavior/retention is approved.
- Development Worker was not changed by this session; Production Worker was not changed or deployed.
- No secrets or secret values were read or printed.

## Release decision

Do not declare Production Ready until all items in `FINAL_REMAINING_TASKS.md` are closed with evidence. In particular: migration/data drift review, private RPC exposure review, authenticated manufacturing E2E, UI acceptance, verified backup + isolated restore drill, and source-backed Manager reconciliation. Auth leaked-password protection is an explicitly accepted non-blocking paid-plan limitation (2026-12-21); the Advisor warning may remain.


## Manufacturing 22023 incident follow-up

Live Production Postgres logs show four repeated SQLSTATE 22023 errors on the first subcontract external-stage dispatch. Exact cause: the UI passed a warehouse ID even though first-stage custody is from the primary subcontractor directly and requires NULL warehouse. Current `development-next` UI now calculates this correctly and passes NULL; later stages require the selected WIP warehouse. Regression assertions were added in commit `d5ea68cb5ddbabf332a5d47d8847a2145d77b4a0`; CI run `50562862440` was queued, not yet verified. No Production Worker deployment or data mutation was performed.

## Function catalog comparison

Live comparison: 445 Test functions vs 453 Production functions; 51 same-signature function definitions differ, one private function is Test-only and nine private Manager-import functions are Production-only. All 11 views have matching definitions. Six inspected manufacturing issue/dispatch helpers match between environments. Migration parity must be handled with forward-only, per-function review.


## Production backup preflight — confirmed blocker

One-time read-only GitHub Actions preflight run `50562871163` failed because all five required secrets were empty/unavailable to that workflow: `PRODUCTION_DATABASE_URL`, `B2_BUCKET`, `B2_KEY_ID`, `B2_APP_KEY`, and `B2_REGION`. The job stopped before connecting to Production or B2. No backup was produced and no bucket/database objects were changed. The secrets must be configured in GitHub Actions before backup readiness can be re-tested.


## Further catalog parity and migration ledger findings

- Test/Production: 193 public RLS policies identical; 11 public views identical; 68 public user-trigger definitions identical (plus six PostgreSQL event triggers in each environment); 943 constraints each. Journal-line one-sided-positive invariant is enforced in both environments under equivalent check expressions.
- 51 raw function hashes differ for same signatures; simple normalization leaves 16 textual residuals, mostly formatting; the manual-journal wrapper path is behaviorally equivalent and sets `is_manual_entry=true`. Nine Production-only Manager import helpers have no EXECUTE grants to PUBLIC, anon, authenticated, or service_role.
- The zero-quantity MGR-PO-26 `subcontract_receipt` movement links to original journal `MF-D073B12D405147`; posted reversal `MF-62C2AC2137E74F` on 2026-12-15 explicitly states goods were never received. The pair nets to zero; preserve the historical row and do not create another receipt.
- Migration `enforce_positive_one_sided_journal_lines` already existed under earlier versions in both ledgers; repeated idempotent application added duplicate same-name entries (Test `20261220010709`, Production `20261220010716`). No schema change occurred. Do not manually repair ledger rows.


## Cloudflare source correlation and Production hotfix

- Development Worker #256 / version `c23c622c-949a-490a-8897-f5f814625415`: Workers Builds metadata confirms source commit `548667ef5eed90a5b265bd0019bb9877dd2a4962` on `development-next` and Test Supabase `zscquwqjcjdzswbwzvsc`. That commit contains the direct first-stage dispatch fix.
- Production Worker version `d9d44e65-b76d-42bd-aee9-f7cc728d9480`: metadata confirms source commit `d16ef0f12190a6fd135817d11ea1f0a9893de0fa` on `main` and Production Supabase `kgnucuzqiauufyiageez`. This deployed source still requires a warehouse for first-stage subcontract dispatch.
- Opened targeted hotfix PR #51 from the exact main baseline. It changes only the stage dispatch UI and regression contract. PR25/PR26 are untouched. PR CI run `50563425686` passed build, Edge Functions and DB invariants; PR #51 remains open/mergeable pending separate Production deployment approval.
- Development regression CI run `50562862440` passed build, Edge Functions, and DB invariants.


## Manager ↔ ERP reconciliation from user-provided source files

Manager export (2026-12-06) and uploaded Excel workbooks reconcile the Manager-vs-ERP snapshot deltas:
- Lacoste: Manager closing 481 vs ERP 1; difference 480 (Manager production order 480 Complete).
- Armani: Manager closing 320 vs ERP 0; difference 320 (Manager production order 320 Complete; ERP plan is 312, an 8-unit conflict).
- Tommy: Manager closing 374 vs ERP 14; difference 360 (Manager order 360 Complete; prior 360 output and purchase/sales flows already match ERP).
Total snapshot delta: 1,160 units; value delta: EGP 94,821.94. MGR-PO-26's 480-unit portion was explicitly reversed because goods were never received; do not post it again. Posted ERP purchases and sales match the Manager spreadsheets. Manager API export has no goods receipts, receipt lines or production-order-cost records; accepted/rejected quantities and unit costs are not evidenced. No inventory/financial write was performed.


## Final lexical schema comparison

- 444 same-signature functions compared after SQL lexical normalization; six residual textual differences reviewed and found formatting-only or behaviorally equivalent.
- 626 public index definitions, 193 RLS policies, 11 view definitions, and 68 public user-trigger definitions are identical (plus six PostgreSQL event triggers in each environment).
- Both environments have 943 constraints; reviewed journal-line and stock-direction checks are semantically equivalent.
- Remaining confirmed column drift: Production-only `created_at` on `journals` and `stock_movements`. No timestamps were synthesized.


## Migration history and Test data limitations

- Exact ledger comparison: Test 400 rows / 394 unique names (6 duplicates); Production 421 / 418 unique (3 duplicates). 357 normalized names shared; 37 Test-only; 61 Production-only. Only one shared name has the same version value; 356 shared names have different version values.
- Branch contains 426 migration files; 12 are not recorded in either ledger. Six Test and 36 Production ledger names have no matching current source file. Do not replay or manually repair.
- Test is not a production-data clone: 5 journals, 10 journal lines, 5 documents, 3 parties vs Production 1,230 journals, 2,816 lines, 232 documents, 38 parties.
- Journal party attribution is 0 lines in Test vs 166 in Production. A transaction-wrapped dry run of the source migrations on Test was rolled back and affected zero rows due the absent Manager dataset.
- Settlement view and branch RPC are invoker in both environments; the view is security_invoker + security_barrier. Private schema exposure in PostgREST still needs dashboard/config verification.


## Production hotfix PR status

PR #51 is open/mergeable and all CI checks passed (run `50563425686`: build, edge-functions, db-invariants). It has not been merged because the project requires separate approval before any Production Worker change. PR25 and PR26 remain untouched.


## Final verification addendum — 2026-12-20

### GitHub / CI
- Development code fix commit: `548667ef5eed90a5b265bd0019bb9877dd2a4962`; regression contract commit: `d5ea68cb5ddbabf332a5d47d8847a2145d77b4a0`.
- CI run `50562862440` passed build, Edge Functions and DB invariants; DB invariant suite: 114/114.
- Production hotfix PR #51 is open, based on exact Production `main` baseline, and its latest CI run `50563425686` passed all three jobs. It has not been merged. A separate approval is required before merge/deployment because that would change Production Worker code.
- PR25 and PR26 remain open and untouched.

### Supabase
- Latest migration ledger counts after the repeated idempotent journal-constraint apply: Test 400, Production 421. Normalized unique migration names: 357 shared, 37 Test-only, 61 Production-only. Duplicate same-name ledger records remain; no manual history repair was performed.
- Catalog comparison: 103 public tables, 11 views, 193 RLS policies, 68 public user triggers, 626 indexes and 943 constraints in each environment. Two Production-only audit columns remain (`journals.created_at`, `stock_movements.created_at`); they are NOT NULL with `now()` defaults and are absent from current generated application types. Do not synthesize historical timestamps in Test.
- Security Advisors report no Critical findings; the remaining warning in both projects is `auth_leaked_password_protection`. By owner decision (2026-12-21), it is an accepted non-blocking paid-plan limitation; no Auth setting change is required for project closure.
- Production received read-only queries only. Test write-path checks were transaction-scoped and rolled back.

### Cloudflare
- Development Worker #256 / version `c23c622c-949a-490a-8897-f5f814625415` remains on source commit `548667ef5eed90a5b265bd0019bb9877dd2a4962` and Test project `zscquwqjcjdzswbwzvsc`.
- Production Worker version `d9d44e65-b76d-42bd-aee9-f7cc728d9480` remains on main commit `d16ef0f12190a6fd135817d11ea1f0a9893de0fa`; no Production Worker deployment or configuration change was made.

### Backup / restore
- One-time preflight run `50562871163` found all five backup secrets unavailable to the workflow. It stopped before database or B2 access. No backup, bucket mutation or restore drill occurred. See `docs/BACKUP_RUNBOOK.md`.

### UI / operational acceptance
- The available browser context was read-only. The Development UI snapshot showed the warehouse list loading/zero while authenticated SQL returned six visible Test warehouses; this needs interactive refresh and Network/Console acceptance. The Production dashboard snapshot showed EGP 428,719.7 stock value and zero production-receipt value, consistent with database evidence.
- No standalone lint script is configured in `package.json`; build TypeScript checks passed, but a separate lint pass cannot be claimed.

### MGR-PO-26 / accounting evidence
- Original journal `MF-D073B12D405147` was reversed by `MF-62C2AC2137E74F`; the posted reversal explicitly states the 480 units were never received and the receipt was reversed to zero. The zero-quantity movement is historical only. WIP EGP 30,102.408 equals material issues EGP 29,877.408 plus freight EGP 225. No receipt or balance change was made.
- Manager API Lacoste totalCost exceeds the Excel snapshot by EGP 144,050, exactly 335 sold units × EGP 430; invoice 138 reports costOfSales zero. The GL/FIFO residuals remain unresolved and are documented in the Manager reconciliation report.

**Deployment conclusion remains `NOT READY — REMAINING BLOCKERS`.**


## MGR-PO-26 reversal / GL-FIFO follow-up

The zero-quantity stock-movement row for MGR-PO-26 is linked to original receipt journal `MF-D073B12D405147` and a posted reversal `MF-62C2AC2137E74F` dated 2026-12-15. The reversal explicitly says goods were never received and reverses EGP 29,877.408 from finished goods back to WIP. The pair nets to zero; MGR-PO-26 remains zero received and WIP EGP 30,102.408. The Manager 2026-12-06 snapshot predates this correction and must not trigger a new receipt.

MGR-PO-27/28 have no ERP receipt, movement, cost or journal records. Their Manager Complete status requires signed receiving/quality records before any receipt is posted. Main Production branch GL/FIFO deltas: 1300 −EGP 70.6516; 1320 +EGP 32,881.7818; WIP 1310 EGP 30,102.408. No changes made.

- Subsequent-stage live QA: a synthetic stage-2 dispatch rejected a missing warehouse, then succeeded with accepted prior-stage output and a branch-valid WIP warehouse; all synthetic rows were rolled back and verified absent.

- Additional read-only check: 15 posted Production-branch journals hit account 1320 without linked stock movements (net credit EGP 66,751.7227). Major examples: FIFO-RESTATE-2026, FIFO-CUT-PHANTOM, MGR-PO-26 reversal, Lacoste COGS correction and ADJREC09. These require journal support review; do not rebuild FIFO.


## Test transactional QA (rolled back)

A synthetic two-stage subcontract scenario passed in a Test transaction: first-stage direct dispatch with NULL warehouse; later stage without warehouse rejected SQLSTATE 22023; later stage with a branch-valid WIP warehouse succeeded and created one send transaction and one custody dispatch. The transaction was rolled back. Post-test reads confirm no residue (5 journals, 10 lines, 5 documents, 1 cash document, one pre-existing draft subcontract job, zero receipts, zero stock movements, zero job costs). Expense-voucher account validation, manual-journal balance validation, and mandatory edit-reason RPC checks also passed in rolled-back Test transactions.

UI acceptance remains incomplete: a read-only authenticated browser snapshot showed zero warehouses/loading while authenticated SQL-role visibility returned six Test warehouses; interactive refresh and network/console checks are still required.


## Product-level FIFO valuation mismatch

Read-only Production comparison: 76 product/warehouse combinations, zero quantity mismatches, but 12 value mismatches > EGP 0.01; aggregate FIFO-layer minus movement-derived value EGP 4,313.981513. Largest: pump waterproof jacket +EGP 3,412.50 at zero qty; summer T-shirt −EGP 2,461.6093; Tommy jacket +EGP 1,804.2446; waterproof fabric +EGP 1,594.50; Derby jacket −EGP 1,038.6432; zipper +EGP 673.6532.

Tommy sales dated 2026-10-28 through 2026-11-28 were created on 2026-12-11 at blended EGP 386.1252/386.1253, while the remaining FIFO layer is 14 units from PI-JV-107 at EGP 515 (EGP 7,210) and movement-derived residual is EGP 5,405.7554. These sales movements predate the 2026-12-13 FIFO cutover and retain pre-cutover weighted-average cost. Test and Production current `fifo_unit_cost` and `post_sales_invoice_impl` definitions are identical; this is a historical transition, not current code divergence. Future backdated postings still need an as-of/chronological-replay policy. No rebuild or correction was executed.

- A read-only authenticated browser snapshot was available but no interaction/refresh/Network/Console control was available. UI acceptance is still open.


## Live revalidation — 2026-12-20 09:40 +02:00

- GitHub `development-next` HEAD `dafdadeac4d3649e1a11923178c0a1508166b5e3`; CI run `50565258120` PASS.
- Supabase Test ledger 400; Production 421; 357 normalized names shared, 37 Test-only, 61 Production-only. Duplicate names: Test 6, Production 3. No ledger changes.
- Cloudflare dev deployment `0ce5527d-5ac4-41ec-8b45-449925d72c77`, version `c23c622c-949a-490a-8897-f5f814625415`; Production deployment `d21501fe-72d7-4dd3-a835-3f502c96a646`, version `d9d44e65-b76d-42bd-aee9-f7cc728d9480`. Neither was changed.
- PR #51 remains open/mergeable, base `main`; merge/deployment deliberately withheld pending separate Production approval.


## Continuation addendum — 2026-12-21

- Live migration ledger mapping refreshed on `main`; see `docs/MIGRATION_LEDGER_RECONCILIATION.md` and `docs/MIGRATION_LEDGER_MAP.csv`. No ledger repair/replay was performed.
- CI passed for commit `6713c67770912d8ce5eb5586b8bad990fb004b0f` (run `50688595616`): build, Edge Functions, and database invariants. Later documentation-only commits require their own CI confirmation.
- Both Supabase projects remain `ACTIVE_HEALTHY`. The sole Advisor warning is the owner-accepted paid-plan leaked-password limitation; no Auth setting was changed.
- Production-only `journals.created_at` and `stock_movements.created_at` remain a documented schema difference; all Production rows are populated. Test was not backfilled.
- Production Worker still routes 100% to v346; v350 is preview-only. Deployment is withheld pending explicit Production approval and subsequent UI retest.
- Deployed Edge Function source parity with `main` was confirmed for `admin-create-user` (Production v5 / Test v10) and `username-login` (Production v5 / Test v4). Runtime invocation tests remain outstanding.
- Browser interactive acceptance and independent Data API Exposed Schemas verification remain unavailable in the current connected session. Owner confirmed saving `private` unchecked in both Dashboard projects.


## Corrected migration reconciliation — 2026-12-21

The previous preliminary name normalization did not strip trailing 14-digit timestamp suffixes. Corrected mapping now removes leading and trailing 14-digit timestamps plus known sync/duplicate suffixes: 395 shared normalized names, 31 Test-only, 55 Production-only; 394 shared version sets differ and one matches. Thirty Production and six Test ledger names have no current main source file; six current source names are absent from both ledgers. See the refreshed CSV/MD mapping.
- The earlier normalization under-counted matches because it stripped only leading timestamps. The refreshed map also strips trailing timestamps, correctly mapping ledger names such as `invoice_settlement_branch_rpc_20261215130000` to their current source file. No database change was made.
- Read-only live private SECURITY DEFINER inventory: Production 235 / Test 227; zero missing search_path, 143 / 135 empty paths, 92 non-empty pinned paths each, zero anon/PUBLIC EXECUTE, authenticated EXECUTE 198 / 199. Non-empty paths remain subject to helper dependency review; no settings/grants were modified.
