# DEPLOYMENT & BACKUP AUDIT — MS Factory ERP

**Stage:** 2 · **Date:** 2026-12-27 · **Mode:** workflow inspection + run-result verification

## 1. Environments

| Item | Test | Production |
|---|---|---|
| Supabase ref | `kgnucuzqiauufyiageez` | `zscquwqjcjdzswbwzvsc` |
| Worker | `ms-factory-erp-dev` | `ms-factory-erp` |
| Deploy workflow | `preview-deploy.yml` | `production-deploy.yml` |
| Migration workflow | `test-migrate.yml` | `production-migrate.yml` (requires a successful backup run id) |

## 2. Guards verified by reading the workflows

- `production-deploy.yml`: fails when `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` are missing; verifies
  the Worker exists; builds with the Production Supabase config; **fails if the Test ref appears in the
  bundle**; **fails if the Production ref does not**; tags `prod-*` on success.
- `production-migrate.yml`: `backup_run_id` is a required input; validates the migration filename against
  the remote `main`.
- `backup.yml`: `pg_dump`, upload to B2, verifies size + SHA-256, then restores into an **isolated**
  PostgreSQL container and asserts key tables.
- `check:env-isolation`: fails the build when a non-Test project is referenced locally.

## 3. End-to-end evidence from the 2026-12-27 rollout

| Step | Run | Result |
|---|---|---|
| Production backup + restore drill | `52153002863` | **success** — `Remote backup SHA-256 and size verified: 4045176 bytes`; `Restore drill: public tables=107, organizations=1`; `Isolated Supabase PostgreSQL restore completed and key-table checks passed` |
| Production migration `20261227200000` | `52153361174` | **success** — ledger row present, function present, grants correct (`anon` denied, `authenticated` allowed) |
| Production deploy | `52153535153` | **success** — served `DashboardPage-B6RtewX5.js` (92,106 bytes) contains `document_detail_bundle` |
| Test migration of the same file | `52112444662` | **success** |

This closes, with dated evidence, the blocker recorded on 2026-12-20 (“production backup preflight
failed: required secrets empty”): the secrets are now populated and the restore drill runs green.

## 4. Findings

| ID | Finding | Severity |
|---|---|---|
| ISSUE-005 | `pg_cron` job `financial-period-health-watchdog` exists on Production only | P3 |
| ISSUE-014 | Migration ledgers 473 vs 470, private functions 281 vs 284, triggers 78 vs 79 | P3 |
| DEP-R1 | No automated down-migration; correction path is forward-only by design — must be stated in the runbook | P4 |

## 5. Assessment

The deployment chain is disciplined and produces evidence: backup before migration, bundle-ref guard,
tag on success, isolated restore drill. This is stronger than typical SME ERP practice. The weakest link
is **Test ≠ Production**, so a green Test run is not proof for Production — every promotion must carry
its own production-side verification.
