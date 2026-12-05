# Database Acceptance Addendum — 2026-12-05

## Scope
- Project: `ms-factory-erp` (Supabase project ref `zscquwqjcjdzswbwzvsc`).
- Test method: transactional SQL on the current experimental database. Every fixture, temporary permission grant, journal and payroll document was enclosed in `BEGIN/ROLLBACK`.
- No schema migration was applied as part of the transactional acceptance fixtures themselves. The separately required transfer-balance guard migration is documented below and was applied to the current test database.

## Verified database baseline
- PostgreSQL 17.12.
- 122 registered migrations.
- 82 public base tables; all 82 have RLS enabled.
- 163 public RLS policies.
- 90 public functions.
- One active organization and one branch (MAIN).
- Current sample data contains five posted QA journals; no stock movements, products, employees, payroll periods or cost centers.

## New acceptance test: foreign-currency payroll and disbursement
A temporary EUR employee was created with monthly salary EUR 1,000 and an exchange rate of 55.25 EGP/EUR dated 2026-12-31. Temporary branch-scoped write grants were used only inside the test transaction.

The authenticated workflow completed:
1. Create payroll draft.
2. Calculate EUR 1,000 net payable.
3. Approve payroll.
4. Post payroll accrual.
5. Verify accrual rate = 55.25 and base-currency journal debit = credit = EGP 55,250.
6. Create a EUR 1,000 cash disbursement using the same locked exchange rate.
7. Approve and post the disbursement.
8. Verify settlement journal debit = credit = EGP 55,250 and the disbursement FX rate equals the accrual FX rate.

Result: PASS. The payroll accrual and settlement journals both balanced at EGP 55,250.

## Treasury transfer balance protection
A production safety gap was found during the USD bank-reconciliation test: transfer posting previously did not compare the requested amount with the source cash/bank ledger balance. Migration `20261205170548_treasury_transfer_balance_guard.sql` was applied to the current project and added:
- Source cash/bank account row locking.
- A transaction-scoped advisory lock keyed by branch and source GL account to serialize transfers from the same source.
- Available-balance calculation from posted journal lines normalized by their stored exchange rate.
- Rejection of a transfer exceeding the available source balance, before journal creation.
- Audit metadata for source balance before and after posting.

Acceptance test (all in one authenticated transaction):
- Seed opening cash: USD 600 at 50 EGP/USD.
- Post a USD 500 cash-to-bank transfer; journal balanced at EGP 25,000.
- Attempt a second USD 101 transfer from the remaining USD 100; it was rejected and remained draft.
- Reconcile the bank statement at USD 500; book closing USD 500 and difference zero.

Result: PASS. All test accounts, opening journal, transfers and reconciliation were rolled back; post-rollback verification returned zero test rows. The live function has the advisory lock and balance guard; `anon` cannot execute the private implementation.

## New treasury acceptance test: foreign-currency bank reconciliation
A temporary USD cash box and bank account were created with temporary branch-scoped treasury/accounting write grants. A USD 500 transfer was posted at 50 EGP/USD.

The workflow completed:
1. Create a cash-to-bank transfer for USD 500.
2. Post the transfer and verify the journal debit = credit = EGP 25,000.
3. Create a bank statement reconciliation with opening USD 0 and closing USD 500.
4. Add a USD 500 credit statement line and match it to the posted transfer.
5. Complete reconciliation and verify book closing USD 500 and difference USD 0.

Result: PASS. The bank statement and ledger reconcile exactly in USD while the accounting journal remains balanced in EGP.

After rollback, all test GL accounts, cash boxes, bank accounts, transfers and reconciliation records returned to zero. The two temporary branch permission rows were rolled back. The profile already had global accounting/treasury module grants created on 2026-12-04; these pre-existing grants were not created or changed by this test.

## New security acceptance test
Under the `authenticated` database role, using a non-existent identity with no grants, the following were denied:
- `hr_create_payroll_draft`
- `hr_save_attendance_penalty_policy`
- `accounting_financial_statement`

Result: PASS. The financial report returned no branch data to the unauthorized identity; payroll and policy writes were denied.

The three Supabase linter findings for authenticated-callable SECURITY DEFINER payroll functions were reviewed. Each function has an empty `search_path`; direct EXECUTE is denied to `anon`, while authenticated execution is permission-checked by the RPC body or the shared branch permission guard. The linter warning is retained for review, not dismissed as a confirmed exploit.

## Rollback verification
After the foreign-currency test, the database contained zero rows for all temporary fixtures:
- Test employee: 0
- Test payroll period: 0
- Test EUR cash box: 0
- Test EUR exchange-rate row: 0
- Temporary HR/accounting/treasury write grants: 0
- Test payroll disbursements: 0

No permanent test records or permissions were left behind.

## CI and repository state
- Migrations `20261205170548_treasury_transfer_balance_guard.sql`, `20261205170908_shared_treasury_source_balance_guard.sql`, `20261205171213_accounting_cash_flow_reporting.sql`, and `20261205171654_harden_cash_flow_category_rpc.sql` are applied and registered on Supabase as migrations 115–118.
- GitHub Actions CI run [47536687547](https://github.com/mahmoudmongi/ms-factory-erp/actions/runs/47536687547) passed on code commit `9197ce67a39341004d0c33aeb07e17e62da889c2` (run 1096).
- CI run [47545902620](https://github.com/mahmoudmongi/ms-factory-erp/actions/runs/47545902620) passed on treasury guard/code commit `57ca1e10d74ca94d9a296faab668a2f531050ecb` (run 1107). CI run [47546710519](https://github.com/mahmoudmongi/ms-factory-erp/actions/runs/47546710519) passed on cash flow UI/code commit `7c3a5c0eefce7e9a43d51476c8353b63dd29bf5e` (run 1119). CI run [47547058095](https://github.com/mahmoudmongi/ms-factory-erp/actions/runs/47547058095) passed on the corrected migration filename and security contract commit `903fee9581c44f52edfc60baa45915e90d9de908` (run 1128), including migration filename validation, all source contracts, npm audit, TypeScript/Vite build and Edge Functions. Later commits only update documentation.
- GitHub Actions CI run [47543130297](https://github.com/mahmoudmongi/ms-factory-erp/actions/runs/47543130297) passed on that commit (run 1101), including both build and Edge Functions jobs. Subsequent branch commits only update this acceptance documentation; no application code changed in them.
- PR #2 remains open and Draft. `main` is unchanged and Cloudflare was not deployed.

## Remaining delivery gates
- Direct isolation testing with two real authenticated users and at least two branches. The current database has only one branch and one profile, so this cannot be honestly marked complete.
- Concurrency testing with two independent database sessions for payroll reservations, inventory posting and bank reconciliation.
- Mid-transaction failure injection and rollback verification for each major posting workflow.
- Full acceptance for internal manufacturing, subcontracting, procurement, returns settlement and cash/bank operations.
- Cash-flow statement and reconciliation, plus FIFO/aging/batch/location inventory traceability.
- Physical-device/browser UI acceptance, backup/restore drill, production security review and user acceptance.
- Supabase Auth leaked-password protection remains disabled and requires an Auth dashboard/plan setting; no paid-plan change was made.
- The current database has one active profile with a MAIN branch assignment and pre-existing global `user_module_access` write grants across 13 modules (including accounting and treasury), but no `user_roles` assignment. These grants predate this test (created 2026-12-04) and were not changed. Confirm whether this broad global access is the intended administrator setup; reduce to least privilege before production if it is not.

This addendum records verified acceptance evidence; it does not declare the ERP ready for production or final delivery.

## Shared treasury outflow protection
- Added a shared SECURITY DEFINER guard, `private.assert_treasury_source_balance`, which takes the same branch/account advisory lock namespace used by transfer posting and checks the posted source-currency ledger balance.
- Wired the guard into cash voucher posting for payment/customer-refund outflows. Multi-tender vouchers are aggregated by GL account before checking, so split tenders cannot bypass the balance limit.
- Wired the same guard into payroll disbursement posting, using the actual base-currency settlement amount converted back through the locked payroll exchange rate.
- Verified on the live database that the cash-voucher and payroll posting implementations call the helper, the helper has an advisory transaction lock, `anon` cannot execute it, and an authenticated identity without treasury permission is denied.
- Transactional helper acceptance test: against USD 100 posted balance, USD 100 was accepted and USD 101 was rejected. All fixtures and journal rows rolled back.
- Remaining: run full end-to-end voucher and payroll outflow tests through their public workflows, and exercise two-session concurrency across transfer/voucher/payroll paths before production.

## Direct cash flow reporting
- Migration `20261205171213_accounting_cash_flow_reporting.sql` adds account-level cash-flow categories (`operating`, `investing`, `financing`, `unclassified`, `excluded`), an audited category-update RPC requiring accounting management permission, and a branch-scoped SECURITY INVOKER direct cash-flow report.
- The report derives movements from posted journals touching active cash/bank GL accounts, excludes cash-to-cash/bank transfers from external operating/investing/financing flows, and reports counterparty account inflows/outflows in the organization base currency.
- The Accounting UI now exposes the cash-flow statement and allows authorized users to classify accounts from the chart of accounts or report. Accounts left unclassified remain visible; excluded accounts are shown but omitted from summary totals.
- Acceptance test on existing QA journal: the customer refund cash-outflow correctly appeared as EGP 30 outflow against account 1200. Temporarily changed its category to operating and verified report category and amount; a no-grant authenticated identity was denied changing the category. The report net of EGP -30 exactly matched the cash/bank ledger movement for the same period. All changes rolled back; existing account category remained unchanged.
- Remaining: classify the real chart of accounts with the finance owner, verify a complete period cash-flow total against bank/cash ledger movements, and test complex journals with multiple cash/bank and non-cash lines.

## Cash flow classification RPC hardening
- Supabase lint initially flagged the public cash-flow category update as SECURITY DEFINER. It was moved behind a SECURITY INVOKER public wrapper; the audited SECURITY DEFINER implementation now resides in the private schema and checks `accounting.manage` before updating the account and audit log.
- Verified live metadata: both public cash-flow RPCs are SECURITY INVOKER, `anon` cannot execute either, and authenticated execution is granted explicitly.
- Repeated the authenticated category-update/report test after hardening: account 1200 classified as operating produced EGP 30 outflow; a no-grant identity was denied. Both tests rolled back.
- Supabase warning count returned to three existing HR SECURITY DEFINER RPCs plus the Auth leaked-password-protection setting; no cash-flow RPC warning remains.

## FIFO inventory layer aging
- Migrations `20261205172030_inventory_fifo_aging.sql` and `20261205172154_fix_fifo_aging_output_name_ambiguity.sql` add a branch-scoped SECURITY INVOKER FIFO layer-aging RPC and a covering ledger index. The calculation allocates outbound quantity against the oldest inbound layers, then reports each remaining layer by warehouse, item, variant, unit cost, value and age bucket (0–30, 31–60, 61–90, 90+ days).
- Inventory UI now includes a FIFO Layers & Aging tab, alongside the weighted-average valuation screen.
- The current database has zero stock movement rows; the protected report correctly returns an empty result. A no-grant authenticated identity was denied access.
- FIFO report-level acceptance used synthetic rows in the actual `stock_movements` table inside one transaction (trigger bypass only for fixture seeding; the protected report itself ran as authenticated): inbound layer L1 = 5 units at EGP 10, L2 = 4 units at EGP 20, outbound = 6; result L1 remaining 0 and L2 remaining 3 with EGP 60 value. The transaction rolled back and the QA product/movement counts returned to zero. This validates the report against the ledger schema, but is not a public stock-posting workflow test because the real sample ledger is empty.
- The first SQL invocation exposed an ambiguous PL/pgSQL output-column reference; it was corrected in migration 120 and the report was re-run successfully.
- CI run [47547584598](https://github.com/mahmoudmongi/ms-factory-erp/actions/runs/47547584598) passed on FIFO implementation/contract commit `131c251ea3b5cf81942183312e6b236ebee9f446` (run 1137), including inventory workflow contracts, migration filename validation, npm audit, TypeScript/Vite build and Edge Functions.
- Remaining: validate FIFO against actual posted receipts/transfers/returns/production movements once sample stock transactions are loaded, and reconcile layer value to the GL inventory control account.

## Detailed subcontractor custody statement
- Migration `20261205172848_subcontractor_custody_statement.sql` adds a SECURITY INVOKER view exposing each external custody dispatch/receipt transaction with job and operation, product/variant, source and destination contractor/warehouse, sent/accepted/rejected quantities, unit and total carrying cost, and signed custody quantity/value.
- The Subcontracting UI now has a third tab, "Custody Movement Statement", alongside job operations and aggregated contractor custody valuation.
- Verified that authenticated can SELECT and anon cannot. The current test database has zero custody transaction rows, so the view returns an empty result; actual contractor movement acceptance remains covered only by the earlier transactionally rolled-back valuation scenario.

- CI run [47548303370](https://github.com/mahmoudmongi/ms-factory-erp/actions/runs/47548303370) passed on detailed subcontractor custody statement/UI commit `3b851ea5a8d4fc758a36645f98deb0b67ae7545c` (run 1146), including migration validation, all operational and inventory contracts, npm audit, TypeScript/Vite build and Edge Functions.

## HR RPC security hardening
- Migration `20261205173312_harden_hr_payroll_rpc_wrappers.sql` moved the three linter-flagged HR payroll SECURITY DEFINER implementations into the private schema, retaining their authenticated identity and branch permission checks.
- Public `hr_create_payroll_draft`, `hr_save_attendance_penalty_policy` and `hr_update_payroll_item` are now SECURITY INVOKER wrappers; private implementations are executable by authenticated/service_role only, while anon/public execute is revoked.
- Re-tested no-grant authenticated calls to payroll draft creation and attendance-policy save; both were denied. Function metadata confirms public wrappers are not SECURITY DEFINER and private implementations remain protected.
- Supabase linter now reports only one warning: Auth leaked-password protection is disabled. No public authenticated-callable SECURITY DEFINER HR warning remains.

- CI run [47548729045](https://github.com/mahmoudmongi/ms-factory-erp/actions/runs/47548729045) passed on HR RPC security contract commit `00b9b5e8766d5196563dbeb487cfee94df19584d` (run 1153), including payroll contract checks, migration validation, operational/inventory checks, npm audit, TypeScript/Vite build and Edge Functions.

## Branch isolation acceptance
- Created a second temporary branch inside a transaction without assigning the existing user to it.
- Under the authenticated role, the user's branch RLS did not expose the temporary branch. Attempts to access its trial balance, cash flow and FIFO reports were all denied/returned the branch validation denial.
- The temporary branch was rolled back; the database still has one real branch. This proves isolation from an unassigned branch for the current user, but does not replace two-distinct-authenticated-user testing.


## Cash flow acceptance — operating inflow/outflow and internal transfer exclusion
- Ran an authenticated SQL acceptance scenario against the current `ms-factory-erp` database inside a single `BEGIN/ROLLBACK` transaction.
- Temporarily granted branch-scoped accounting write and reports read access only inside the transaction; changed account 6100 and account 1200 categories to operating only for the test.
- Posted a synthetic EGP 100 operating expense paid from the active cash GL account; the protected report returned cash outflow 100 and net cash flow -100 for account 6100.
- Posted a synthetic EGP 250 customer-receipt journal into the active cash GL account; the report returned cash inflow 250 and net cash flow +250 for account 1200.
- Posted a synthetic EGP 75 cash-to-bank transfer between the active cash and bank GL accounts; the report excluded the transfer from external cash flow, as required.
- Combined assertion passed: two counterpart accounts, total inflow EGP 250, total outflow EGP 100 and net cash flow +EGP 150; the internal transfer did not appear as an external flow.
- Post-rollback verification: zero `QA-CF-*` journals, zero temporary module grants, and both account categories restored to `unclassified`. No persistent configuration or sample data was changed.
- Remaining: review the complete chart-of-accounts classification with the finance owner and reconcile a full operating period to the actual cash/bank ledger; the live database still has only QA accounting activity and no operational cash/bank transactions.


## Internal production end-to-end acceptance
- Executed the complete internal manufacturing workflow against the current `ms-factory-erp` Supabase database using the authenticated role and the real public RPCs.
- Created temporary raw-material and finished-good products, then established opening raw stock through the stock-count workflow: 20 PCS at EGP 5/unit.
- Created and released a BOM/order for 4 finished units, with 2 PCS raw material required per finished unit (8 PCS planned).
- Issued 8 PCS to production; recorded 7 PCS consumed and 1 PCS returned to the raw warehouse.
- Added EGP 20 direct labor cost; received 4 finished units split into 3 accepted and 1 rejected.
- Verified finished unit cost EGP 13.75 = (7 × EGP 5 material consumption + EGP 20 labor) / 4 planned units; raw warehouse balance 13 PCS; finished-goods balance 3 PCS; production order completed with accepted 3/rejected 1.
- Verified receipt and production-cost journal references were populated, rejected-output scrap journal was balanced at EGP 13.75, and every opening/issue/return/cost/receipt/scrap journal for the scenario had equal debit and credit.
- The complete test ran in one `BEGIN/ROLLBACK` transaction. Post-rollback checks returned zero QA products, production orders, stock counts, stock movements and journals.
- This closes the main successful internal-production flow acceptance. Remaining: failure-injection and concurrent material issue/receipt tests, formal quality/rework workflow, reservation before issue, and planned-vs-actual variance reporting.


## Treasury opening balance and GL mapping guard acceptance
- Applied migration `20261205174615_validate_treasury_gl_account_mapping.sql` to the current Supabase database. New/updated cash boxes and bank accounts must reference an active, posting asset GL account in the configured 10xx/11xx range belonging to the same organization. Existing rows are intentionally not rewritten.
- Updated the Treasury UI to show only active posting asset accounts, reject invalid selections before save, display a warning on legacy invalid mappings, and disable opening-balance actions for those mappings.
- Live QA inspection found the existing cash box `QA-RET-CASH` points to aggregate account 1000 (`allow_posting=false`). The opening-balance RPC correctly rejected it. This existing QA mapping was not permanently changed because prior QA journals reference account 1000.
- Cash opening-balance acceptance: temporarily remapped the QA cash box to posting account 1100 inside a transaction, posted EGP 1,000 against equity account 3100, verified a balanced 1,000/1,000 journal and duplicate-opening rejection; rollback restored the original 1000 mapping and left zero opening-balance rows.
- Bank opening-balance acceptance: posted EGP 5,000 against equity account 3100 to the existing bank account mapped to active posting account 1010, verified a balanced 5,000/5,000 journal and duplicate-opening rejection; rollback left zero opening-balance rows.
- Invalid mapping acceptance: attempted to create a bank account mapped to aggregate account 1000; the new database trigger rejected it. No invalid test bank remained.
- Result: PASS for cash/bank opening-balance workflows and duplicate protection. Before live operation, finance must correct the legacy QA cash-box mapping after deciding how to reconcile its historical QA journal balance; do not silently rewrite historical postings.


## Treasury GL mapping guard CI verification
- The first CI attempt on the guard/UI patch exposed a literal escaped newline in `TreasuryPage.tsx`; all contract checks passed, but TypeScript correctly failed compilation.
- Fixed the source formatting in commit `567f4d1664155c6eb5cc4bb422d10ca0e281f311`.
- GitHub Actions CI run [47549997089](https://github.com/mahmoudmongi/ms-factory-erp/actions/runs/47549997089) (run 1166) passed on the corrected code commit: migration filename validation, mobile/UI contracts, payroll contracts, operational and treasury mapping contracts, inventory contracts, npm audit, TypeScript/Vite production build, artifact upload and Edge Function typecheck.

- Repeated the invalid mapping test under the real `authenticated` role with the existing treasury/accounting grants: direct insertion of a bank account mapped to aggregate account 1000 was rejected by the trigger. Post-rollback query confirmed zero `QA-BAD-GL*` rows.

## Sales invoice collection and bank reconciliation end-to-end acceptance
- Seeded a temporary posted sales invoice for EGP 500 with a posted AR/revenue journal, then used authenticated public RPCs to create, approve and post a bank receipt allocated to that exact invoice.
- Created a bank statement with opening 0 and closing EGP 500, added the deposit line as a statement credit, matched it to the posted bank receipt and completed reconciliation.
- Verified the receipt journal debits the configured bank GL and credits receivables for EGP 500, with debit = credit; reconciliation stored statement closing EGP 500, book closing EGP 500 and difference zero.
- Entire flow was executed in one `BEGIN/ROLLBACK` transaction. Post-rollback checks returned zero temporary product, invoice/order documents, cash receipt, reconciliation and journal rows.
- This adds direct acceptance coverage for invoice allocation, voucher approval/posting and bank-statement matching in one connected workflow. Full-period real bank reconciliation remains open because the live QA database has no representative operational transaction history.


## Purchase invoice payment and bank reconciliation end-to-end acceptance
- Seeded a temporary posted supplier invoice for EGP 500 with a posted expense/AP journal and a temporary bank opening balance of EGP 5,000.
- Through authenticated RPCs, created a bank payment allocated to the supplier invoice, approved it and posted it. The settlement journal debited AP and credited the bank for EGP 500 and balanced.
- Reconciled the payment as a statement debit of EGP 500 against opening EGP 5,000 and closing EGP 4,500; the report stored book closing EGP 4,500 and zero difference.
- Full flow used `BEGIN/ROLLBACK`; post-rollback checks returned zero QA product, purchase documents, payment voucher, reconciliation and opening balance rows.


## One-step purchase invoice / receipt acceptance
- The first attempt was correctly blocked because both existing QA financial periods are closed; no purchase or stock records were left by the failed attempt.
- Re-ran the test after temporarily opening one QA financial period inside the same `BEGIN/ROLLBACK` transaction.
- Used authenticated `create_purchase_invoice_one_step` to generate and approve a purchase order, receive 10 units into the warehouse (9 accepted, 1 rejected), and create/post the supplier invoice.
- Verified invoice total EGP 450 (9 accepted × EGP 50), accepted stock movement 9 units, rejected quantity 1, and a balanced AP/inventory invoice journal with EGP 450 payable.
- Rollback verification: the temporary financial period returned to `closed`; zero QA products, purchase documents, receipts or stock movements remained.
- Operational readiness note: current database has no open financial period. This is expected QA state but must be addressed by opening the correct operating period through the approved accounting workflow before any live posting.


## Additional UI and configuration delivery — 2026-12-05
- [x] Workflow visibility preferences in Settings for sales orders, delivery notes, sales returns, purchase orders, receiving/inspection and purchase returns. Preferences are client-side per browser; hiding a workflow does not revoke access or delete data. Customer/supplier invoices remain visible by default.
- [x] Audited financial-period reopening: a reason (minimum 10 characters) is required, action is logged in audit_log, and reopening is rejected when another open period overlaps. Public RPC is SECURITY INVOKER over a permission-checked private SECURITY DEFINER implementation; anon cannot execute.
- [x] Configurable organization-scoped product types with RLS and authenticated-only table grants. Built-in types are seeded for every organization; custom type insert is validated in an authenticated rollback test.
- [x] Purchase invoice form can create a raw-material item through the warehouse-scoped product creation RPC, assigns it to the selected warehouse, and filters the item selector by default warehouse. The accepted quantity enters stock only when the invoice/receipt is posted.
- [x] Internal production order flow can create a finished-good item, open a BOM form for that item, then return to the order with the newly created BOM selected. Authenticated RPC acceptance created product + BOM + production order inside a transaction and rolled back; verified zero fixtures remain.
- [x] Date filters added to sales/purchase invoice registers, sales/purchase orders, internal production orders, subcontractor jobs, customer delivery notes, goods receipts and sales/purchase returns.
- [x] Supabase security advisors after new migrations report only the existing Auth leaked-password-protection warning; no new database security warnings remain.
- [x] CI run [47560451161](https://github.com/mahmoudmongi/ms-factory-erp/actions/runs/47560451161) passed (run 1201): migration validation, UI/mobile contracts, payroll/operations/inventory checks, npm audit, TypeScript/Vite build, production artifact upload and Edge Function typecheck.
- [ ] Extend period filters to remaining accounting, treasury, HR and inventory ledgers; review each screen's relevant date semantics.
- [ ] Finish mobile-first screen composition and manual device/browser camera acceptance; current CSS has responsive layouts but no real-device acceptance yet.
- [ ] Complete detailed invoice and reports layout review, including exports and print output.


## Latest database snapshot and migration synchronization — 2026-12-05
- Added and applied five migrations for audited period reopening, wrapper hardening, organization-scoped product types, built-in type seeding and table-grant hardening. Repository filenames are synchronized to the live applied versions: `20261205192536`, `20261205192611`, `20261205192917`, `20261205193435`, `20261205193513`.
- Database now has 128 applied migrations, 83 public tables with RLS enabled on all 83, 167 policies and 91 public functions.
- Authenticated rollback test verified custom product type insertion. Finished product + BOM + production order creation passed under authenticated RPCs and was rolled back; zero test rows remain.
- Security advisors show only the existing leaked-password-protection warning. Both financial periods remain closed; no audit rows from the reopen test remain.
- CI [47561278760](https://github.com/mahmoudmongi/ms-factory-erp/actions/runs/47561278760) passed on code head `8b89d55` (run 1219).


### Final UI validation — 2026-12-05
- CI run [47561506954](https://github.com/mahmoudmongi/ms-factory-erp/actions/runs/47561506954) passed on code head `499c399` (run 1223), including production build/artifact upload and Edge Function typecheck.
- No database changes were needed for the final reports/custody filter presentation pass.

## Pre-merge review follow-up — 2026-12-05

- Rechecked the latest recorded CI run for commit `a9dd3cdeb389ca7dba03b83f2715b7adb5898d1f`: both build and Edge Function jobs passed. New follow-up commits were added after that run; no CI run is currently visible for the new head, so those edits are **not yet CI-verified**.
- Read-only inspection of the current Supabase project confirmed that `public.cost_centers` and its four branch policies already exist. The pending delivery migration `20261205220000_accounting_cost_centers.sql` now drops those named policies before recreating them, preventing a duplicate-policy failure when this migration is applied to the existing schema.
- The same pending migration now adds indexes for the four currently unindexed foreign-key paths reported by the database advisor: cost-center creator, organization, composite parent scope, and product type reference. The already-applied product-type migration was left unchanged; the new indexes are placed in a still-pending migration so they will actually execute in this database.
- Current database migration history ends at `20261205193513`; the branch's later accounting statement and cost-center statement migrations remain unapplied. No migration was applied as part of this review.
- The database advisor still reports leaked-password protection disabled. This is an Auth configuration item requiring an explicit dashboard/configuration change; it was not changed here.
- Invoice and treasury voucher previews currently use the browser print dialog (`window.print()`). They do not yet create a PDF Blob/File or provide direct file sharing to WhatsApp. This remains an open delivery item; do not describe the current print action as completed PDF-file sharing.
- Manual browser/device acceptance, Arabic print-output inspection, and a complete end-to-end role/branch acceptance pass remain required before the PR can be marked ready for merge.



## Applied to current Supabase test database — 2026-12-05

The user explicitly authorized applying the remaining delivery-branch migrations to the current test database. The following four migrations were applied successfully in order:

- `20261205203400_accounting_financial_statements`
- `20261205203402_accounting_report_branch_filter`
- `20261205203404_accounting_cost_centers`
- `20261205203405_accounting_cost_center_statement`

The Supabase migration history records all four versions. The repository migration files were renamed to these exact recorded versions to keep CLI migration history synchronized and prevent a later deployment from attempting to reapply them. The operational-workflow contract test was updated to read the synchronized filenames.

Post-apply verification returned:
- `journal_lines.cost_center_id` exists.
- Both financial-statement and cost-center statement RPCs exist.
- The four branch-scoped cost-center RLS policies exist.
- All seven expected indexes exist, including journal/date, journal-line/account, cost-center scope/creator and product-type indexes.
- Database totals: 132 migrations, 83 public tables, RLS enabled on all 83, 167 policies, and 91 public functions.

No business/test rows were deleted or reset. The migrations were schema/function/index/policy changes only. The security advisor still reports leaked-password protection disabled; this remains an Auth configuration follow-up. CI was rerun after the filename synchronization and contract-test update: GitHub Actions run 1251 completed successfully (build, all workflow contract checks, dependency audit, and Edge Function typecheck).

 
## Document PDF sharing and Cloudflare release guard — 2026-12-05

- Real PDF file generation and file sharing were added to customer invoices, supplier invoices and treasury vouchers. The PDF is rendered from the browser document DOM into image-backed PDF pages, preserving browser-rendered Arabic shaping; this is not a selectable-text PDF. Web Share file support is used where available, otherwise the file is downloaded for manual WhatsApp attachment.
- Wrangler preview failed because `wrangler.jsonc` did not contain a `previews` block. Added an empty block and an automated contract check.
- Cloudflare production builds were configured to run `npx wrangler deploy` automatically on main. To honor the user's merge-only request without an implicit production release, the production deploy command is temporarily a harmless echo. Preview deploys remain configured as `npx wrangler preview`.
- This is a release-safety change only; no production Worker deployment was performed.
