# FINAL PROJECT AUDIT — MS Factory ERP

> **سجل تاريخي — لا يمثل الحالة الحالية.** الحالة الحالية في `docs/FINAL_DELIVERY_REVIEW_2026-12-21.md` و`docs/UAT_2026-12-21.md` و`PROJECT_LOG.md` و`README.md`.


**Assessment time:** 2026-12-20 09:40 +02:00  
**Status:** `NOT READY — REMAINING BLOCKERS`  
**Repository branch:** `development-next`  
**Audited branch HEAD at refresh:** `dafdadeac4d3649e1a11923178c0a1508166b5e3`

## Executive result

The latest GitHub CI run on the audited commit is fully successful (run `50565258120`, push event): build/typecheck, application contract suite, dependency security audit, Edge Function typecheck, and database invariants all passed. Live Supabase and Cloudflare state was re-read. This does **not** establish Production readiness: migration history still diverges, UI and authenticated manufacturing E2E acceptance are incomplete, Auth leaked-password protection remains disabled, and Production backup/restore has not been proven.

## Verified live evidence

### GitHub
- Repository: `mahmoudmongi/ms-factory-erp`; branch `development-next`.
- HEAD: `5d4214fe4eb5789e581faf507bf9d26b9e043d08`.
- Latest CI run: `50559454777`, completed successfully. Jobs: `build`, `edge-functions`, `db-invariants` — all success.
- Open PR #51 remains open and mergeable; it contains the isolated first-subcontract-stage UI hotfix targeting `main`. It is not merged because that would trigger Production Worker deployment, which is expressly gated on separate approval. PR25 and PR26 remain untouched.
- Default branch remains `main`. Its `.github/workflows/backup.yml` is the QA backup workflow; Production backup workflow exists on `development-next` only.

### Supabase
- Test: `ms-factory-erp-Test`, project `zscquwqjcjdzswbwzvsc`; migration ledger **399**.
- Production: `MS-Factory-ERP`, project `kgnucuzqiauufyiageez`; migration ledger **420**.
- Normalized migration-name comparison: **357 shared**, **37 Test-only**, **61 Production-only**. The differences are not safe to reconcile by replaying historical migrations or editing ledger rows. Several Production-only migrations have data/reconciliation semantics.
- Public catalog comparison: 103 tables in each environment; same table-name set. Eleven public views, 193 public policies and 626 public indexes in each environment.
- The only detected public table-column differences are Production-only `created_at` columns on `stock_movements` and `journals`. No synthetic timestamps were added.
- Security issue scan on both environments currently returns only `auth_leaked_password_protection` warning; Critical-severity query on Production returned no findings.
- Catalog scan: 0 public SECURITY DEFINER functions, 0 unsafe/missing search_path among SECURITY DEFINER functions, and 0 public SECURITY DEFINER functions executable by anon. Private SECURITY DEFINER functions exist (227 Test / 235 Production); authenticated has USAGE on schema `private` and EXECUTE on many private functions (199 Test / 198 Production). Their API exposure and least-privilege intent still need a complete review; do not infer they are publicly reachable solely from catalog counts.
- No matching 22023 or dispatch-related rows were returned from `public.error_logs` in the last 24 hours on either environment. This is not proof that the original user-reported failure is resolved.
- No migration, data write, balance change, FIFO rebuild, or Production mutation was performed in this audit.

### Cloudflare
- Account connection identified one account; Development Worker `ms-factory-erp-dev` latest deployment is version `c23c622c-949a-490a-8897-f5f814625415`, deployment #256, at 2026-12-20 00:24:44 UTC.
- Production Worker `ms-factory-erp` latest deployment is unchanged from 2026-12-19 20:21:43 UTC. No Production Worker mutation or deployment was made.
- Dev Worker version metadata reports no additional resource bindings. Existing roadmap records Workers Builds linked to `development-next` and Test project settings; the version API response itself does not independently expose the build's Supabase environment variables.
- A read-only authenticated browser snapshot was available, but no click/refresh/Network/Console control was available; UI acceptance remains incomplete.

### Backup and reconciliation
- Production backup workflow is present on `development-next`, guarded by expected project ref `kgnucuzqiauufyiageez`. Default branch `main` still contains the separate QA backup workflow.
- GitHub Secrets metadata cannot be safely inspected with the available connector. Therefore no backup was started and no Restore Drill was claimed.
- Manager ↔ ERP evidence is documented in `docs/MANAGER_ERP_RECONCILIATION_20261219.md`. The outstanding differences require original source documents and dated valuation/COGS evidence. No stock receipt, stock adjustment, journal, FIFO rebuild, or financial correction was made.

## Work performed in this session
1. Re-read GitHub branch, open PR, current commit, workflow runs/jobs, backup workflows, delivery roadmap, and Manager reconciliation report.
2. Re-read Test and Production migration ledgers, issues/advisors, table catalogs, and selected security catalog properties.
3. Compared live table/column signatures and key catalog counts.
4. Re-read Cloudflare account, Development and Production Worker deployment histories, settings, secrets metadata names, and Development deployed-version metadata.
5. Created this audit, remaining-task register, and deployment report; updated the delivery roadmap on `development-next`.

## Explicit exclusions
- No PR25/PR26 changes or merges.
- No Production Worker deployment or configuration change.
- No Supabase project deletion/reset.
- No manual migration-ledger edits or blind migration replay.
- No Production data, stock, FIFO, journal, settlement, or balance changes.
- No backup run before secret-presence verification; no Restore Drill without a verified backup and isolated restore target.

## Final decision

`NOT READY — REMAINING BLOCKERS`. A green CI and healthy project connections are necessary but insufficient. See `FINAL_REMAINING_TASKS.md` and `FINAL_DEPLOYMENT_REPORT.md`.


## Additional manufacturing incident investigation — 2026-12-20

### SQLSTATE 22023 root cause found from live Production logs

- Queried the live unified PostgreSQL logs for SQLSTATE `22023` (24-hour window).
- Production contained four repeated PostgREST calls between 2026-12-19 11:59:29 and 12:13:16 UTC, all with the same exact database message: `The first subcontract stage transfers directly from the primary subcontractor; do not select a warehouse`.
- This is not a stock shortage or a missing material. The first external stage is designed to move semi-finished output directly from the primary subcontractor to the first-stage contractor, so its dispatch must pass `p_warehouse_id = NULL`. A company warehouse is required only for a subsequent stage receiving accepted output from the preceding stage.
- Current `development-next` source in `src/modules/production/ProductionStagesPage.tsx` has the correct distinction: `requiresDispatchWarehouse(op)` is false for the first subcontract stage and the RPC sends `p_warehouse_id: null`; later stages require and validate an active branch warehouse.
- Added explicit regression contract assertions to `scripts/check-operational-workflows.mjs` in commit `d5ea68cb5ddbabf332a5d47d8847a2145d77b4a0`. Its CI run `50562862440` was queued at the time of this update; do not record it as passing until completed.
- No newer matching Production 22023 event was returned after the four historical calls in the queried window. This is encouraging but not a substitute for authenticated UI retesting against the deployed build.
- The Production Worker was not deployed or modified. The source fix is therefore not declared live in Production.

### Deeper Test ↔ Production function-definition comparison

- Compared live `pg_get_functiondef` hashes for public/private functions: Test 445, Production 453.
- Same-signature function bodies differ for **51** functions; one private function exists only on Test and nine private Manager-import functions exist only on Production.
- All **11/11** public views have matching definitions.
- The six key manufacturing material/dispatch helpers inspected (`issue_production_materials_selected_impl`, `issue_production_materials_impl`, `dispatch_subcontract_materials_impl`, `dispatch_external_production_operation_impl`, `dispatch_subcontract_external_operation_impl`, and `receive_subcontract_external_operation_impl`) have matching Test/Production definitions.
- This reinforces that migration ledger parity cannot be fixed by blindly replaying SQL. Each function-body difference needs owner, dependency, and data-effect classification before any forward-only change.

### Log interpretation caution

The Test project's 22023 log results include deliberate negative tests and CI rollback assertions; those are expected validation failures, not user-facing production incidents. The four repeated first-stage warehouse errors were found in Production PostgREST logs.


## Production backup preflight result — 2026-12-20

A one-time, read-only GitHub Actions preflight was run on commit `53aa7ca1be3251933eb46e52e633db1e9f15a74e` (run `50562871163`). It safely checked secret presence without printing values and failed before any database or B2 access because all five workflow secrets were empty/unavailable: `PRODUCTION_DATABASE_URL`, `B2_BUCKET`, `B2_KEY_ID`, `B2_APP_KEY`, `B2_REGION`. No backup was created, no B2 object was touched, and no database connection/write was attempted. R7 is therefore confirmed blocked by missing/unavailable GitHub Actions secrets, not merely unverified metadata.


## Further live catalog and ledger verification — 2026-12-20

- Rechecked RLS: all 193 public policies match exactly between Test and Production.
- Rechecked views: all 11 public views match exactly.
- Rechecked triggers: 68 public user triggers in each environment; all trigger names and trigger definitions match. Ten trigger-function hashes differ, but the corresponding function text differences are formatting/whitespace-only in the reviewed definitions.
- Rechecked constraints: 943 in each environment. The `journal_lines` one-sided-positive rule is enforced in both environments, but under different constraint names/overlapping weaker checks. Test has `journal_lines_exactly_one_side_positive`; Production has the equivalent stronger expression as `journal_lines_check`. The stock-movement single-direction checks are also semantically equivalent. No invalid journal-line amounts exist in either environment.
- Raw function-definition hashes differ for 51 same-signature functions. A simple comment/whitespace normalization reduced this to 16 residual text differences; manual review found most are formatting, and the journal wrapper structure difference is behaviorally equivalent (both paths set `journals.is_manual_entry=true`). No substantive behavior divergence was established in the reviewed set. One private manual-journal helper is Test-only; nine Production-only `mgr_import_*` private functions have no EXECUTE grants for PUBLIC, anon, authenticated, or service_role.
- The zero-quantity Production stock-movement row for MGR-PO-26 is linked to original receipt journal `MF-D073B12D405147`; a posted reversal `MF-62C2AC2137E74F` on 2026-12-15 explicitly states goods were never received. The receipt/reversal pair nets to zero; retain the zero-quantity row as historical evidence and do not create another receipt.

### Migration-ledger caution from this pass

The migration name `enforce_positive_one_sided_journal_lines` already existed in both ledgers (Test version `20261220000153`, Production `20261220000158`). A repeated idempotent apply was then recorded again by the migration tool at Test `20261220010709` and Production `20261220010716`. The SQL made no schema change because the equivalent validated constraint already existed in both environments. This created duplicate same-name ledger entries; do not manually edit migration history. Reconcile only with a supported migration-history repair plan and source-controlled version mapping.


## Cloudflare build-to-commit correlation and Production hotfix — 2026-12-20

- Development Worker `ms-factory-erp-dev`: deployment #256, version `c23c622c-949a-490a-8897-f5f814625415`, build `701344a1-bc58-45f0-8168-be1654e9f8d7`, successful. Workers Builds metadata confirms branch `development-next`, source commit `548667ef5eed90a5b265bd0019bb9877dd2a4962`, and Supabase URL points to Test project `zscquwqjcjdzswbwzvsc`. Fetching `ProductionStagesPage.tsx` at that exact commit confirms the first-stage NULL-warehouse fix is included.
- Production Worker `ms-factory-erp`: deployment version `d9d44e65-b76d-42bd-aee9-f7cc728d9480`, build `1c73fb43-8d44-4ed1-a195-595df274934b`, successful. Metadata confirms branch `main`, source commit `d16ef0f12190a6fd135817d11ea1f0a9893de0fa`, and Supabase URL points to Production `kgnucuzqiauufyiageez`. That source commit still unconditionally requires/sends a warehouse for the first subcontract stage.
- Created isolated hotfix branch `hotfix/first-subcontract-stage-warehouse-20261220` from the exact Production main HEAD and opened PR **#51** to main. It ports only the first-stage direct-dispatch fix and regression assertions; PR25 and PR26 were not modified.
- PR #51 check run `50563425686` completed SUCCESS for build, Edge Functions and DB invariants. PR #51 remains open/mergeable and is not merged because separate Production Worker deployment approval is required.
- The matching regression CI on `development-next` commit `d5ea68cb5ddbabf332a5d47d8847a2145d77b4a0` completed PASS for all three jobs.


## Manager ↔ ERP source-document reconciliation update — 2026-12-20

The user-provided Manager API export and Excel files were parsed and reconciled against live Production documents and stock valuation. The three Manager production orders (Lacoste 480, Armani 320, Tommy 360) are marked Complete; purchase/sales line quantities match ERP posted invoices. The Manager 2026-12-06 snapshot differs from ERP by 480 + 320 + 360 = 1,160 units and EGP 94,821.94 in value. This is a snapshot delta, not a receipt recommendation: the 480-unit MGR-PO-26 receipt was explicitly reversed on 2026-12-15 because goods were never received; MGR-PO-27/28 remain unverified. MGR-PO-27 has an 8-unit plan conflict (Manager 320 vs ERP planned 312). The API export contains zero goods receipts, zero receipt lines and zero production-order-cost records, so accepted/rejected quantities and cost allocations remain unproven. No receipt, stock, journal, valuation, or FIFO changes were made.


## Final catalog parity refinement — 2026-12-20

A lexical SQL comparison was run across 444 same-signature public/private functions after stripping comments and normalizing whitespace outside quoted literals:
- Only six function definitions remain textually different.
- All six were reviewed: `create_journal_draft` uses a Test-only private helper while Production sets the same `is_manual_entry=true` flag in the public wrapper; `create_quality_inspection`, both draft-return wrappers, and both product guard triggers differ only in formatting/terminator layout. No material behavior difference was identified in this six-function set.
- One Test-only private helper (`create_manual_journal_draft_impl`) and nine Production-only private `mgr_import_*` helpers remain; the nine Production-only helpers have no EXECUTE grants to PUBLIC, anon, authenticated or service_role.
- All 626 public index definitions match exactly, all 193 RLS policies match exactly, all 11 public views match exactly, all 68 public user trigger definitions match, and the 943-constraint inventories have only semantically equivalent naming/overlap differences in the reviewed journal/stock direction checks.
- The remaining confirmed structural column delta is Production-only `created_at` on `journals` and `stock_movements`. Decide whether to backport to Test; do not fabricate historical timestamps.

This means the 37/61 migration-only history is not evidence of 98 missing schema objects. Catalog parity is substantially closer than the ledger suggests, but the migration files still require per-file review before reconciling history.


## Migration-ledger identity and Test data sufficiency — 2026-12-20

### Exact ledger identity comparison

- Test: 400 migration rows, 394 unique normalized names (six duplicate names).
- Production: 421 migration rows, 418 unique normalized names (three duplicate names).
- Normalized shared migration names: 357; Test-only: 37; Production-only: 61.
- Only **one** of the 357 shared names has the same version value in both ledgers; **356** shared names have different version values. This indicates independently timestamped application/history, not necessarily different SQL results.
- Development branch contains 426 migration files. Of the shared names, 356 have a source file in the branch. Twelve branch migration names are absent from both ledgers; six Test-ledger names and 36 Production-ledger names have no matching current source file.
- Four of the 12 pending branch files are explicitly labeled legacy duplicates. Other pending files include data-attribution and FIFO/accounting changes; they must not be applied just to reduce counts.
- No supported migration-history repair operation is available through the connected Supabase API. Do not edit `supabase_migrations.schema_migrations` directly and do not replay the 356 shared migrations.

### Test database is a schema/invariant environment, not a production-data clone

Read-only live counts:
- Test: 5 journals, 10 journal lines, 5 documents, 3 parties.
- Production: 1,230 journals, 2,816 journal lines, 232 documents, 38 parties.

A transaction-wrapped dry run of the two source-controlled journal-line party-attribution migrations was executed on Test and rolled back. It attributed zero rows because Test has no Manager-import journals. Production currently has 166 attributed journal lines. This confirms Test cannot validate this data backfill against the real Manager dataset without a sanitized fixture/approved data clone.

### Security / settlement follow-up

- `invoice_settlement_status` is `security_invoker=true, security_barrier=true` in both environments; `invoice_settlement_for_branch` is SECURITY INVOKER in both. The later `SECURITY DEFINER` migration is superseded by the invoker-view design and should not be replayed.
- Authenticated and anon cannot CREATE in `public` or `private`; authenticated has USAGE on `private`. The nine Production-only Manager import helpers have no EXECUTE grants to PUBLIC, anon, authenticated or service_role.
- The API exposed-schema setting is not readable from the connected project metadata/DB catalog. Confirm that `private` is not in PostgREST exposed schemas before closing the private-RPC exposure review.
- Test has 0 `journal_lines.party_id` values; Production has 166. This affects party-balance attribution (not journal debit/credit totals). The source-controlled migrations use Manager invoice/manual-journal evidence, but the data backfill was not rerun because Test lacks the underlying Manager journals and a production data write would require approval.


## Production hotfix PR validation result — 2026-12-20

- PR #51 (`hotfix/first-subcontract-stage-warehouse-20261220` → `main`) is open and mergeable.
- CI run `50563425686` completed SUCCESS: `build`, `edge-functions`, and `db-invariants` all passed. The build includes the updated operational contract asserting NULL warehouse for the first subcontract stage and a required selected warehouse for later stages.
- PR #51 has not been merged. The project instruction requires separate approval before any Production Worker change; merging to `main` triggers the Production build/deployment. PR25 and PR26 remain untouched.


## Live QA transactional verification — 2026-12-20

All write-path checks below ran only against Supabase Test project `zscquwqjcjdzswbwzvsc`, inside explicit transactions that were rolled back. No Production write was performed.

- **Raw-material issue:** insufficient stock was rejected atomically; the valid issue completed with the expected stock movements and job transition; repeating the request was rejected without a second issue.
- **External subcontract dispatch:** dispatch before material issue was rejected. For the first external stage, a non-NULL warehouse produced the expected SQLSTATE `22023` guard and left the operation, transaction and custody tables unchanged. Repeating the call with `NULL` succeeded and created exactly one operation-send transaction and one custody-dispatch row.
- **Expense voucher:** a valid EGP 100 draft with a matching allocation was created; an EGP 99 allocation against an EGP 100 voucher was rejected with `23514`.
- **Manual journal:** a balanced EGP 100/100 journal posted successfully; an unbalanced EGP 100/90 draft could not be posted and remained draft (`23514`).
- **Reasoned edits:** blank reasons were rejected with `22023` by invoice-line, trade-document-line, purchase-return and sales-return edit RPCs.
- **Post-rollback verification:** no QA voucher, journal, stock fixture or operation-send/custody rows remained; the financial period was closed again and the operation's sent quantity remained zero.
- CI run `50562862440` passed build, Edge Functions and DB invariants; the DB invariant job reports **114/114 passing**. PR #51's latest run `50563425686` also passed all three jobs.

The first-stage warehouse mismatch is therefore closed at the database/source level on `development-next`: the UI sends `NULL` for stage 1 and requires a branch-valid WIP warehouse for later stages. The same fix is in Development Worker #256 (source commit `548667ef5eed90a5b265bd0019bb9877dd2a4962`). Production still runs the old main baseline; PR #51 is open but is not merged or deployed because a separate Production approval is required.

## Production MGR-PO-26 reversal-chain clarification — 2026-12-20

The zero-quantity `subcontract_receipt` row is not an un-reversed receipt:
- Original posted journal `MF-D073B12D405147` transferred EGP 29,877.408 from WIP 1310 to finished goods 1320.
- Posted reversal `MF-62C2AC2137E74F` has `reversal_of` pointing to that original journal and explicitly records that goods were never received and the 480-unit receipt was reversed to zero on 2026-12-15.
- The original/reversal pair nets to zero in WIP and finished goods. The zero-quantity stock movement remains historical evidence only; no receipt row exists and no stock quantity was added.
- Material issues of EGP 25,200.000 and EGP 4,677.408 plus the EGP 225.000 freight cost leave EGP 30,102.408 in WIP, matching account 1310. No new receipt or reversal is appropriate.

The Manager API Lacoste totalCost EGP 175,065.00 exceeds the Excel snapshot EGP 31,015.00 by EGP 144,050.00, exactly 335 sold units × EGP 430.00; Manager invoice 138 reports costOfSales zero. This is an API valuation-summary discrepancy, not authority to change ERP inventory. The separate GL/FIFO residuals remain documented in the Manager reconciliation report.

## UI and tooling limitations

A read-only authenticated browser context was available, but no browser interaction/control action was available for full UI acceptance. The Development page snapshot showed zero warehouses/loading while an authenticated SQL role query returned six visible Test warehouses; this requires a browser refresh and interactive Network/Console check before UI acceptance can pass. The Production dashboard snapshot showed stock value EGP 428,719.7 and zero production-receipt value, consistent with the read-only database checks.

The repository has no `lint` script or configured ESLint command in `package.json`; TypeScript checking is included in the successful build, but a separate lint result cannot be claimed.


### Final trigger-count clarification
The final catalog query counted 68 non-internal user triggers in the public schema in each project (plus six PostgreSQL event triggers). Earlier 69-trigger references were superseded by this final query. All 68 public trigger names and definitions match.


## MGR-PO-26 reversal and GL/FIFO chain independently verified — 2026-12-20

A read-only Production recheck confirmed the MGR-PO-26 zero-quantity movement is linked to original receipt journal `MF-D073B12D405147`; a posted reversal `MF-62C2AC2137E74F` on 2026-12-15 reverses EGP 29,877.408 and explicitly states the goods were never received. The pair nets to zero. WIP account 1310 remains EGP 30,102.408 from two material issues (EGP 25,200 + EGP 4,677.408) and freight (EGP 225). Therefore the 480-unit Manager snapshot delta is stale/overstated after the later reversal, not a missing ERP receipt.

MGR-PO-27/28 have no ERP receipts, stock movements, costs or related journals. Their Manager Complete status and 2026-12-06 item snapshot do not prove accepted goods. No stock or financial adjustment was made.

Main Production branch GL/FIFO comparison was rechecked: account 1300 EGP 197,339.3668 vs FIFO EGP 197,410.0184 (−70.6516); account 1320 EGP 264,191.4467 vs FIFO EGP 231,309.6649 (+32,881.7818); WIP 1310 EGP 30,102.408. All scoped to the main Production organization/branch.


### Subsequent-stage live QA extension — 2026-12-20

A synthetic two-stage subcontract fixture was created only inside a Test transaction:
- Stage 2 with no source warehouse was rejected with SQLSTATE 22023.
- After recording an accepted 360-unit receipt from stage 1 into a branch-valid WIP warehouse, dispatch of stage 2 through that warehouse succeeded and created exactly one send transaction plus one custody dispatch.
- The transaction was rolled back. Follow-up queries confirmed the temporary stage, receipt transaction, send transaction and custody rows were all absent; the original job and first stage returned to their prior draft/pending/zero-completed state.


### Journal-only finished-goods postings (read-only)
A Production-branch query found 15 posted journals affecting account 1320 with no linked stock-movement rows; their net is credit EGP 66,751.7227. Notable entries include `FIFO-RESTATE-2026` (+EGP 50,071.25 debit), `FIFO-CUT-PHANTOM` (+EGP 3,364.95 debit), MGR-PO-26 reversal (−EGP 29,877.408), Lacoste COGS correction (−EGP 72,469.4465), and `ADJREC09` (−EGP 16,922.6749). These are accounting-only postings, not stock movements; their supporting review trail must be considered when reconciling GL 1320 to FIFO. No adjustment was made.


## Test transactional manufacturing/accounting validation — 2026-12-20

A synthetic two-stage subcontract scenario was executed inside a single Test transaction and rolled back:
- First subcontract stage accepted direct dispatch with `p_warehouse_id=NULL`.
- Later-stage dispatch without a warehouse rejected with SQLSTATE `22023`.
- Later-stage dispatch with a branch-valid WIP warehouse succeeded and created one send transaction plus one custody dispatch record.
- The transaction was rolled back. Independent post-test reads show Test still has 5 journals, 10 journal lines, 5 documents, 1 cash document, one pre-existing draft job `SC-2026-0001`, zero subcontract receipts, zero stock movements and zero subcontract-job costs. No test fixture residue remains.
- Additional Test RPC transaction checks: expense-voucher draft without expense account rejected; balanced manual-journal draft accepted and unbalanced draft rejected; invoice/trade-document line edits rejected without reason and accepted with valid reason (all rolled back).

A read-only authenticated browser snapshot was available, but no browser interaction/control capability was available. The snapshot showed zero warehouses while the authenticated SQL-role check returned six visible Test warehouses; refresh/network/console interaction is still required before UI acceptance.


### Production account-1320 GL-only journal review — 2026-12-20

A read-only Production query identified 15 posted Main-branch journals affecting account 1320 without a matching stock-movement journal link. Their aggregate net effect is a credit of EGP 66,751.7227. Major entries include FIFO-RESTATE-2026 (EGP 50,071.2500 debit), FIFO-CUT-PHANTOM (EGP 3,364.9500 debit), MGR-PO-26 reversal MF-62C2AC2137E74F (EGP 29,877.4080 credit), Lacoste invoice-138 COGS correction MF-D038B39AE12D48 (EGP 72,469.4465 credit), and ADJREC09 (EGP 16,922.6749 credit). These are GL-only corrections/reclassifications, not physical movements. The net credit does not by itself explain the remaining positive account-1320 GL/FIFO difference of EGP 32,881.7818; each journal requires its supporting source and approval. No journal or stock data was changed.


## Product-level FIFO valuation diagnostic — 2026-12-20

Read-only comparison across the main Production organization/branch found 76 product/warehouse combinations with **zero quantity mismatches** between stock movements and FIFO layers, but 12 value mismatches greater than EGP 0.01. Aggregate FIFO minus movement-derived value is **EGP 4,313.981513**. Largest differences include: pump waterproof jacket +EGP 3,412.50 at zero quantity; summer T-shirt −EGP 2,461.6093; Tommy jacket +EGP 1,804.2446; waterproof fabric +EGP 1,594.50; Derby jacket −EGP 1,038.6432; zipper +EGP 673.6532.

Tommy sales movements were created 2026-12-11 with historical movement dates 2026-10-28 to 2026-11-28. All 550 sales units were recorded at EGP 386.1252/386.1253, matching the blended average of 84@500 + 360@316.5962 + 120@515, while the remaining FIFO layer is 14@515 = EGP 7,210 and movement-derived residual is EGP 5,405.7554. Tommy's sales movements were created 2026-12-11, before the 2026-12-13 FIFO cutover; their blended unit costs reflect pre-cutover weighted-average costing. Test and Production currently have identical `fifo_unit_cost` and `post_sales_invoice_impl` definitions. The movement-vs-layer delta is historical transition evidence, not a current code divergence. The helper has no as-of date parameter, so future backdated postings need a chronological-replay policy review. No FIFO/GL change was performed.


## Cloud-only execution revalidation — 2026-12-20 09:40 +02:00

- [x] Re-read GitHub `development-next`: HEAD `dafdadeac4d3649e1a11923178c0a1508166b5e3`; latest push CI run `50565258120` completed successfully.
- [x] Re-read live migration ledgers: Test 400, Production 421; normalized names 357 shared, 37 Test-only, 61 Production-only. Only one shared normalized name has the same version value. Duplicate normalized names remain (Test 6, Production 3). No migration ledger or schema was changed; history remains unsafe for blind replay/reconciliation.
- [x] Re-read Cloudflare deployment APIs: Development Worker latest deployment `0ce5527d-5ac4-41ec-8b45-449925d72c77`, version `c23c622c-949a-490a-8897-f5f814625415`, 2026-12-20 00:24:44 UTC; Production latest remains `d21501fe-72d7-4dd3-a835-3f502c96a646`, version `d9d44e65-b76d-42bd-aee9-f7cc728d9480`, 2026-12-19 20:21:43 UTC. No Worker deployment was triggered.
- [x] Re-read PR #51: open, mergeable, targets `main`, head `b91ce52ab1e19945394e1e915641456ec236f8a6`; no merge performed due the explicit Production deployment approval gate.
- [ ] Remaining gates persist: Auth leaked-password protection Dashboard setting; private-schema PostgREST exposure confirmation; interactive authenticated UI/E2E acceptance; five unavailable Production backup secrets and Restore Drill; Manager source documents/accounting approval; safe migration-history reconciliation.


## Live continuation checkpoint — 2026-12-21

- Current normalized migration comparison is maintained in `docs/MIGRATION_LEDGER_RECONCILIATION.md` and `docs/MIGRATION_LEDGER_MAP.csv` on `main`; live counts Test 440 / Production 453 ledger rows and 458 SQL files. No migration ledger changes were made.
- CI for commit `6713c67770912d8ce5eb5586b8bad990fb004b0f` passed all three jobs (run `50688595616`: build, Edge Functions, database invariants). Documentation commits after that SHA are being validated by their own CI runs; verify latest `main` head before release.
- Owner accepted `auth_leaked_password_protection` as a non-blocking paid-plan limitation. The Advisor warning may remain; no Auth configuration change is pending or required.
- The owner confirmed `private` was unchecked and saved in Supabase Data API Exposed Schemas in both projects. This connector cannot read that dashboard allowlist and the connected browser context is unavailable, so independent verification remains open. Authenticated still has `USAGE` on `private` and 199/198 EXECUTE grants to private SECURITY DEFINER routines in Test/Production; do not revoke without a full wrapper/dependency review.
- Production-only `journals.created_at` and `stock_movements.created_at` remain NOT NULL `timestamptz DEFAULT now()` columns. All 1,230 Production journals and 464 Production stock movements have values; Test lacks both columns. No synthetic timestamps or Test DDL were applied.
- Production Worker remains v346 at 100% traffic; v350 is preview-only. Production deployment/traffic changes remain gated on separate explicit approval.
- Deployed Edge Function code matches `main`: `admin-create-user` Production v5 / Test v10 (`verify_jwt=true`); `username-login` Production v5 / Test v4 (`verify_jwt=false`). Runtime invocation tests remain open.
- Live Production FIFO reconciliation refreshed: 76 product/warehouse/variant combinations, 0 quantity mismatches, 12 value differences > EGP 0.01; aggregate layer minus movement value EGP 4,313.981513. Fifteen posted account-1320 journals lack linked stock movements (net credit EGP 66,751.7227). No FIFO/GL adjustment was made.
- Backup remains blocked by missing GitHub Actions secrets: `PRODUCTION_DATABASE_URL`, `B2_BUCKET`, `B2_KEY_ID`, `B2_APP_KEY`, `B2_REGION`. No secret values were accessed or changed.
- Interactive UI acceptance, independent PostgREST exposure confirmation, migration-ledger supported repair, fresh Manager evidence, Accounting sign-off, Production Worker deployment, and backup/restore drill remain open. Overall status stays NOT READY.


## Corrected migration reconciliation — 2026-12-21

The previous preliminary name normalization did not strip trailing 14-digit timestamp suffixes. Corrected mapping now removes leading and trailing 14-digit timestamps plus known sync/duplicate suffixes: 395 shared normalized names, 31 Test-only, 55 Production-only; 394 shared version sets differ and one matches. Thirty Production and six Test ledger names have no current main source file; six current source names are absent from both ledgers. See the refreshed CSV/MD mapping.
- The earlier normalization under-counted matches because it stripped only leading timestamps. The refreshed map also strips trailing timestamps, correctly mapping ledger names such as `invoice_settlement_branch_rpc_20261215130000` to their current source file. No database change was made.
- Read-only live private SECURITY DEFINER inventory: Production 235 / Test 227; zero missing search_path, 143 / 135 empty paths, 92 non-empty pinned paths each, zero anon/PUBLIC EXECUTE, authenticated EXECUTE 198 / 199. Non-empty paths remain subject to helper dependency review; no settings/grants were modified.
