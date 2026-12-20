# FINAL REMAINING TASKS — MS Factory ERP

**Overall status:** `NOT READY — EXTERNAL APPROVALS / ACCOUNTING EVIDENCE / MIGRATION HISTORY REMAIN`  
**Last live verification:** 2026-12-21

- Owner decision (2026-12-21): `auth_leaked_password_protection` is an accepted, non-blocking limitation because enabling it requires a paid Supabase feature. It is intentionally excluded from remaining tasks and the Production-readiness blocker list. The Supabase Advisor may continue reporting the warning; no Auth setting was changed.  
**Work branch:** `main` only  
**Production branch:** `main`

## Executive state

- PR #51 (`fix: allow direct dispatch from first subcontract stage`) is already merged into `main` (merge commit `16736094e050245daff17175497e457cf3594395`). The fix is present in current main source. Production Worker still routes 100% to v346; v350 is an uploaded preview version, not the active Production deployment. No deployment was performed during the latest continuation.
- Development Worker #256 is deployed with the first-subcontract-stage NULL-warehouse fix against Test. Production Worker remains unchanged and still contains the old warehouse-required UI.
- Test transaction checks for first/later subcontract dispatch, material issue, duplicate prevention, expense voucher, balanced journal, and mandatory edit reasons passed and were rolled back. No fixture residue remains.
- Supabase Edge Functions `admin-create-user` are ACTIVE v5 (Production) / v10 (Test), `verify_jwt=true`, and their deployed `index.ts` matches `main` exactly. `username-login` is ACTIVE v5 / v4, `verify_jwt=false`; deployed source matches `main` after line-ending/trailing-whitespace normalization. Runtime invocation tests remain unavailable; no function was invoked or redeployed.
- No Production business-data, stock, journal, FIFO, settlement or Worker change was made in this audit. One idempotent/no-op constraint migration was re-applied to both Supabase projects; see R1 for the resulting duplicate ledger entries.

## Remaining tasks

| ID | Area | State | Closure condition |
|---|---|---|---|
| R1 | Migration history / ledger parity | BLOCKED — SUPPORTED REPAIR PLAN REQUIRED | Live source-backed mapping (2026-12-21; normalize by removing leading 14-digit timestamp and known `_prod_sync` / `_legacy_duplicate` suffix): Test 440 rows / 426 distinct names / 10 normalized duplicate groups; Production 453 rows / 450 distinct names / 3 normalized duplicate groups. After removing both leading and trailing 14-digit timestamps plus known sync/duplicate suffixes, 395 normalized names are shared; Test has 31 names and Production 55 names unique to their ledgers. Only 1 of 395 shared names has a matching version; 394 version sets differ. Thirty Production ledger names and six Test ledger names have no current source file; six current source names are in neither ledger. The complete row-level mapping and source/effect review are in `docs/MIGRATION_LEDGER_RECONCILIATION.md` and `docs/MIGRATION_LEDGER_MAP.csv`. These are historical rename/consolidation and ledger-drift findings, not proof that replaying migrations is safe. Do not edit `supabase_migrations.schema_migrations` directly, run `migration repair`, or replay old migrations. |
| R2 | Schema parity | OPEN — TWO COLUMN DIFFERENCES | Both environments have 103 public tables, 11 views, 193 RLS policies, 626 indexes and 943 constraints. All 193 policy definitions, 11 view definitions and 68 public user-trigger definitions match; six PostgreSQL event triggers also exist in each. Live catalog confirms `journals.created_at` and `stock_movements.created_at` exist only in Production as NOT NULL `timestamptz DEFAULT now()`; Production has 1,230 journals and 464 stock movements and all rows have a value (journal range 2026-12-11 13:55:03–2026-12-17 17:31:23 UTC; movement range 2026-12-11 13:55:03–2026-12-13 06:59:12 UTC). Test has neither column. No Test backfill or synthetic timestamp was made. These appear as Production-only audit fields with no current migration source; require owner decision whether to retain as intentional environment difference or add a forward-only Test migration after exact data semantics are agreed. |
| R3 | Private SECURITY DEFINER exposure | PARTIALLY VERIFIED — API CONFIG CHECK OPEN | No public SECURITY DEFINER was found. Across all private SECURITY DEFINER routines, neither project has a missing search_path or anon/PUBLIC EXECUTE grants; 143 Production / 135 Test use empty search_path and 92 in each use a non-empty pinned path. Authenticated has USAGE on schema `private` and EXECUTE on 198 Production / 199 Test routines; authenticated/anon cannot CREATE in public/private. Non-empty paths are not automatically exploitable but require dependency/least-privilege review. Owner confirmed the Dashboard `private` Exposed Schemas checkbox was unchecked and saved in both projects. Supabase connector has no read-only Data API configuration endpoint, SQL cannot prove the Dashboard allowlist, and connected browser is unavailable; independent verification remains open. Catalog still shows authenticated USAGE on `private` and EXECUTE on 199 Test / 198 Production private SECURITY DEFINER routines; do not revoke grants until wrapper/helper dependency review is complete. |
| R4 | Manufacturing SQLSTATE 22023 | FIX MERGED TO MAIN — PRODUCTION DEPLOYMENT / UI RETEST OPEN | Main source contains the first-stage direct-dispatch fix and regression assertions. PR #51 was merged as `16736094e050245daff17175497e457cf3594395`. Live Cloudflare API (account ID corrected to `44df0894a9f04c748517b992196bbb4b`) confirms 100% of Production traffic remains on Worker v346 (`7efd8c37-6ae9-4fea-b056-fd5595eaf0b6`); v350 (`3a2947c6-7a88-42c9-b83b-0226dbc288cc`) is uploaded preview-only. Do not deploy or change traffic without separate explicit Production approval. After an approved release, perform authenticated UI retest. |
| R5 | UI acceptance | BLOCKED — INTERACTIVE BROWSER CONTROL | A read-only authenticated browser snapshot showed zero warehouses/loading while an authenticated SQL-role check returned six visible Test warehouses. No click/refresh/Network/Console control is available. The 18 UI acceptance areas still require an interactive authorized browser session and recorded outcomes. |
| R6 | Production backup readiness | BLOCKED — FIVE GITHUB SECRETS MISSING | One-time preflight run `50562871163` confirmed these secrets are unavailable: `PRODUCTION_DATABASE_URL`, `B2_BUCKET`, `B2_KEY_ID`, `B2_APP_KEY`, `B2_REGION`. It exited before DB/B2 access. Add them in GitHub Actions Secrets (never commit or paste values into chat), then rerun the preflight. Preserve the QA backup workflow on `main`. |
| R7 | Backup + Restore Drill | OPEN — DEPENDS ON R6 | After R6, run a guarded Production backup to private B2, validate manifest SHA-256 and pg_restore TOC, then restore only into an isolated temporary target and compare critical table counts/invariants. Never restore over Production. |
| R8 | Manager ↔ ERP reconciliation | SOURCE REVIEW COMPLETE — RECEIPT / ACCOUNTING APPROVAL BLOCKED | Manager 2026-12-06 snapshot differs from ERP by Lacoste 480, Armani 320, Tommy 360 (1,160 units; EGP 94,821.94 value delta). This is a snapshot delta, not a receipt instruction. MGR-PO-26's 480-unit receipt was posted then reversed on 2026-12-15 because goods were never received; the Manager snapshot predates that correction. MGR-PO-27/28 have no ERP receipts, stock movements, costs or journals despite Manager Complete status. MGR-PO-27 is 8 units over ERP plan (312 vs Manager 320). Obtain a current Manager snapshot and signed receiving/quality/cost records before considering any receipt or valuation/GL/FIFO change. |
| R9 | Deployment/source correlation | CLOSED | Development Worker #256 is correlated to commit `548667ef5eed90a5b265bd0019bb9877dd2a4962` on `development-next` and Test Supabase. Production Worker is correlated to commit `d16ef0f12190a6fd135817d11ea1f0a9893de0fa` on `main` and Production Supabase. |
| R10 | Historical FIFO cutover / GL reconciliation | OPEN — ACCOUNTING REVIEW | 76 product/warehouse combinations have zero quantity mismatches between stock movements and FIFO layers; 12 have value differences > EGP 0.01 (aggregate FIFO minus movement-derived EGP 4,313.981513). Tommy movements predate the 2026-12-13 FIFO cutover and reflect historical weighted-average costing; current Test/Production FIFO functions are identical. Main Production branch GL/FIFO deltas: account 1300 −EGP 70.6516; account 1320 +EGP 32,881.7818. Fifteen posted account-1320 journals have no linked stock movements (net credit EGP 66,751.7227). Reconcile source support with Accounting; do not rebuild FIFO or post COGS/GL adjustments without explicit approval. |
| R11 | Final delivery | OPEN | Close R1-R10 with evidence, rerun CI on the final code commit, verify Production deployment only after explicit approval, complete UI acceptance, and publish signed handoff. |

## Important source-backed findings

### MGR-PO-26/27/28
- MGR-PO-26 original receipt journal `MF-D073B12D405147` was reversed by posted journal `MF-62C2AC2137E74F` on 2026-12-15. The reversal explicitly states the goods were never received. The zero-quantity stock-movement row is linked to the original journal and is historical only.
- MGR-PO-26 WIP account 1310 is EGP 30,102.408 = two material issues (EGP 25,200 + EGP 4,677.408) + freight EGP 225. The receipt/reversal pair nets to zero. Do not create another receipt.
- MGR-PO-27/28 have zero ERP receipt rows, stock movements, job costs and related journals. Manager Complete status alone does not prove physical receiving/quality acceptance.
- Manager API export contains zero goods-receipt, receipt-line and production-order-cost records.
- Manager Lacoste API `totalCost` exceeds the Excel snapshot by EGP 144,050 (=335 × EGP 430); Sales Invoice 138 has `costOfSales=0`, so API totalCost retains sold-unit cost and must not be used as closing inventory value.

### GL / FIFO
All figures below are scoped to Production organization `23de778d-b852-42d5-9403-da2b56849425`, branch `614f90b7-0da2-4d21-9e5d-d795d775a9d8`:
- Account 1300 GL EGP 197,339.3668 vs FIFO EGP 197,410.0184 (−EGP 70.6516).
- Account 1310 WIP EGP 30,102.408.
- Account 1320 GL EGP 264,191.4467 vs FIFO EGP 231,309.6649 (+EGP 32,881.7818).
- Fifteen posted account-1320 journals have no linked stock movements, net credit EGP 66,751.7227; major entries include FIFO-RESTATE-2026, FIFO-CUT-PHANTOM, MGR-PO-26 reversal, Lacoste COGS correction and ADJREC09.
- The separate legacy branch `22222222-2222-4222-8222-222222222222` must not be mixed into these figures.

### Test data sufficiency
- Test currently has 5 journals, 10 journal lines, 5 documents, 3 parties, one pre-existing draft subcontract job, zero subcontract receipts, zero stock movements and zero subcontract-job costs.
- Production has 1,230 journals, 2,816 journal lines, 232 documents and 38 parties.
- A transaction-wrapped dry run of Manager party-attribution migrations on Test affected zero rows and was rolled back; Production has 166 journal lines with `party_id`. A sanitized production-like fixture or approved data clone is required before validating this data backfill on Test.

### Security and function parity
- 444 same-signature public/private functions were compared with SQL lexical normalization; only six textual differences remain, all reviewed as formatting or behaviorally equivalent.
- 626/626 public index definitions, 193/193 RLS policies, 11/11 views and 68/68 public user triggers match. Each environment has six PostgreSQL event triggers.
- Test and Production `private.fifo_unit_cost` and `private.post_sales_invoice_impl` definitions are identical.
- `invoice_settlement_status` is `security_invoker=true, security_barrier=true` and `invoice_settlement_for_branch` is SECURITY INVOKER in both environments.
- Authenticated cannot CREATE in `public` or `private`; private schema exposure in PostgREST still needs dashboard/config verification.

## CI and PR evidence

- PR #51 is merged into `main` as `16736094e050245daff17175497e457cf3594395`; its original CI run `50563425686` passed build, edge-functions, and db-invariants.
- PR25 and PR26 remain untouched.
- Latest documentation-only branch CI run `50564968524` was still in progress at last check; the targeted hotfix PR CI is complete and green.
- No standalone lint command is configured in `package.json`; TypeScript checking is included in the successful build.

## Known migration ledger side effect from this audit

The idempotent constraint migration `enforce_positive_one_sided_journal_lines` was re-applied through the Supabase migration API on both Test and Production after the equivalent check was confirmed present. It made no business-data or constraint change, but the API generated additional same-name ledger entries (Test version `20261220010709`, Production `20261220010716`). No manual ledger edit was performed. Include these in the supported ledger-reconciliation plan; do not delete them manually.

## Safety constraints retained

- PR25 and PR26 untouched.
- PR #51 merged; no Production Worker deployment or traffic change without separate approval.
- No Supabase reset/deletion.
- No manual migration-ledger edits or blind replay.
- No Production stock, journal, settlement, FIFO, COGS or balance changes.
- No backup/restore before secret verification and isolated restore target.


## Live recheck — 2026-12-20 09:40 +02:00

- GitHub `development-next` HEAD: `dafdadeac4d3649e1a11923178c0a1508166b5e3`; latest CI run `50565258120` PASS.
- Current Supabase migration ledgers: Test 400 / Production 421; normalized names 357 shared, 37 Test-only, 61 Production-only; duplicate normalized names Test 6 / Production 3. No ledger edits or historical replays were performed.
- PR #51 remains open/mergeable and targets `main`; do not merge without the separately required Production Worker approval. PR25/PR26 untouched.
- Cloudflare dev latest version remains `c23c622c-949a-490a-8897-f5f814625415` (2026-12-20 00:24:44 UTC); Production remains `d9d44e65-b76d-42bd-aee9-f7cc728d9480` (2026-12-19 20:21:43 UTC). No deployments performed.


## Live revalidation — 2026-12-21 continuation

- PR #51 is merged and the first-subcontract-stage fix is present in current `main`; the previous "PR open" wording above is superseded by this checkpoint.
- Cloudflare Production remains 100% on Worker v346. Worker v350 is uploaded with preview only. No deployment or traffic update was performed.
- `admin-create-user` is ACTIVE on Production v5 and Test v10, `verify_jwt=true` in both; deployed `index.ts` matches `main` byte-for-byte in both projects. Runtime invocation tests remain blocked by the available connector surface. Recent `function_edge_logs` rows have blank `function_name` fields, so they cannot confirm whether this function was invoked.
- CI on docs-only main commit `57f380be032912b253b57ee7045c4f79e403def7` run `50686536077`: build and edge-functions succeeded; db-invariants was still running at the time of this note.
- Cron: Production 168/168 successful runs in the last seven days; Test 31/31 successful runs in the retained window (history begins 2026-12-19 16:05 UTC). No failures observed.
- Vault: zero stored secrets in both projects; no application functions reference Vault. Data API Exposed Schemas remain a Dashboard-only verification gate.
- No Production DB/Auth/Worker write, migration, deployment, or business-data change occurred.
