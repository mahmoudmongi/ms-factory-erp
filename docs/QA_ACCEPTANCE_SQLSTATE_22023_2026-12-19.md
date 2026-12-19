# QA Acceptance Status — SQLSTATE 22023 Production Dispatch

Date: 2026-12-19  
Repository branch: `development-next`  
Test Supabase: `ms-factory-erp-Test` (`zscquwqjcjdzswbwzvsc`)  
Production Supabase: `MS-Factory-ERP` (`kgnucuzqiauufyiageez`)

## Automated regression — PASS

- PR #34: `test(production): cover subcontract external stage dispatch sequence`.
- Merged into `development-next` using squash merge.
- Merge commit: `417f2133b1e7ec0fd8a9a01899eaf26ae0cc0311`.
- PR head tested: `6ba321df0810f9a47a8ee806ba79daf8e82e98ba`.
- GitHub Actions run: `50518784327`, completed successfully.
- Jobs: `db-invariants`, `edge-functions`, and `build` — all PASS.
- The `db-invariants` job runs `npm run test:db`, which replays migrations in disposable PGlite and does not connect to Supabase.
- Covered cases: first external stage dispatched without company warehouse; custody evidence; later stage blocked before predecessor completion; accepted/rejected quantities separated; dispatch above accepted quantity rejected; subsequent stage dispatched from selected warehouse with custody evidence.

## Test Supabase environment

- Project status at latest check: `ACTIVE_HEALTHY`.
- Relevant public tables exist: `production_orders`, `production_operations`, `subcontract_jobs`, `subcontract_job_materials`.
- The previously inspected Test data had no production orders or production operations; one pre-existing draft subcontract job and its two material rows were not modified.
- No live operational acceptance test has been executed.

## Live acceptance status: NOT RUN / BLOCKED

Automated PGlite regression passing does not prove authenticated live UI/RPC acceptance against Test.

To close live acceptance safely:
1. Confirm a valid Test client public/anon key and ensure it is not confused with Production credentials.
2. Prepare isolated Test fixtures for internal production issue, subcontract material dispatch, and external-stage chain, using a dedicated test actor with explicit permissions.
3. Use a transaction-capable harness with a verified single-session transaction/rollback, or a disposable isolated fixture with deterministic cleanup.
4. Execute successful and rejection paths; verify stock, custody, ledger, document status, idempotency, and branch isolation.
5. Prove cleanup/rollback leaves no fixture rows or balance changes and record before/after evidence.

## Environment safety

- No SQL writes or migrations were executed during this follow-up.
- No Production database access, writes, migrations, or deployments were performed.
- Test remains the only permitted environment for future acceptance writes/migrations.
- Keep the live acceptance checkbox in `docs/DELIVERY_ROADMAP.md` unchecked until the above evidence exists.
