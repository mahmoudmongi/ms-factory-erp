# QA Acceptance Status — SQLSTATE 22023 Production Dispatch

Date: 2026-12-19  
Repository branch: `development-next`  
Test Supabase: `ms-factory-erp-Test` (`zscquwqjcjdzswbwzvsc`)  
Production Supabase: `MS-Factory-ERP` (`kgnucuzqiauufyiageez`)

## Verified

- GitHub Actions run `50517987358` completed successfully.
- `db-invariants`: PASS.
- `edge-functions`: PASS.
- `build`: PASS, including application contract validation, dependency security audit, TypeScript and build.
- Test project status: `ACTIVE_HEALTHY`.
- Test schema contains the relevant production and subcontracting tables and active branch warehouses.
- Current Test data at inspection:
  - `production_orders`: 0 rows.
  - `production_operations`: 0 rows.
  - `subcontract_jobs`: 1 existing draft job.
  - `subcontract_job_materials`: 2 existing rows belonging to that draft job.
- Existing draft subcontract job: `SC-2026-0001`; its existing materials have zero sent/consumed/returned/waste quantities.

## Acceptance test status: NOT RUN / BLOCKED

No live operational acceptance test was executed. The Test project has no production order or production operation fixtures. The one existing subcontract job and its two material rows are pre-existing test data and were not modified.

A safe, fully reversible end-to-end run was not attempted because the available SQL execution interface does not provide an independently verified guarantee that a multi-statement `BEGIN … ROLLBACK` script shares one database session/transaction. Calling dispatch RPCs against live Test data without that guarantee could leave stock, custody, ledger, or document state behind. No synthetic records or inventory movements were created.

Required to close acceptance:
1. Provide a disposable isolated Test fixture set (organization/branch/product/BOM or subcontract job/contractor/warehouse/stock and a test-authenticated actor with the required permissions), or a verified transaction-capable test harness.
2. Execute internal production material issue, subcontract material dispatch, first external-stage dispatch without warehouse, subsequent-stage dispatch with accepted prior-stage quantity, and all expected rejection cases.
3. Verify stock/custody/ledger/document effects and idempotency, then prove rollback/cleanup leaves no fixture rows or balance changes.
4. Record actual RPC results and before/after balances before marking acceptance complete.

## Environment safety

- No SQL writes or migrations were executed for this acceptance follow-up.
- No Production database access or writes were performed.
- No deployment to either Worker was performed.
- The acceptance checkbox in `docs/DELIVERY_ROADMAP.md` must remain unchecked until the above test passes.
