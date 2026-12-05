# Database Acceptance Addendum — 2026-12-05

## Scope
- Project: `ms-factory-erp` (Supabase project ref `zscquwqjcjdzswbwzvsc`).
- Test method: transactional SQL on the current experimental database. Every fixture, temporary permission grant, journal and payroll document was enclosed in `BEGIN/ROLLBACK`.
- No schema migration was applied in this test pass.

## Verified database baseline
- PostgreSQL 17.12.
- 114 registered migrations.
- 82 public base tables; all 82 have RLS enabled.
- 163 public RLS policies.
- 87 public functions.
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
- GitHub Actions CI run [47536687547](https://github.com/mahmoudmongi/ms-factory-erp/actions/runs/47536687547) passed on code commit `9197ce67a39341004d0c33aeb07e17e62da889c2` (run 1096).
- Latest CI-verified code commit: `b7ad3f6daad05e761f12e54bfad5f3a42e5ce070`.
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
- The sole current profile has a MAIN branch assignment but no explicit `user_module_access` grants or `user_roles` assignment in the database snapshot. No permanent privilege was granted during testing. Confirm the intended administrator role before enabling normal user acceptance.

This addendum records verified acceptance evidence; it does not declare the ERP ready for production or final delivery.
