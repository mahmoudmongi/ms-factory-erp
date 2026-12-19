# MS Factory ERP — Database Environment Registry

| Role | Display name | Supabase project ref | Status | Allowed use |
|---|---|---|---|---|
| Production | `MS-Factory-ERP` | `kgnucuzqiauufyiageez` | Active | Live production operations and guarded backups only |
| Legacy Test (former QA) | `ms-factory-erp-Test` | `zscquwqjcjdzswbwzvsc` | Active, retained but **not approved for development/acceptance** | Read-only audit and preservation until Production is verified and a separate retirement decision is approved |

**Important:** The old QA and Test names refer to the same legacy Supabase project. Its existence does not make it an approved development environment. Do not use it for local development, previews, migrations, synthetic fixtures, or E2E acceptance.

## Development environment policy

- There is currently **no approved dedicated non-production Supabase project**.
- The Production project `kgnucuzqiauufyiageez` is forbidden for local development, previews, test fixtures and acceptance transactions.
- The legacy Test project `zscquwqjcjdzswbwzvsc` is also forbidden for development, migrations and acceptance tests. Do not delete it until Production has been verified and a separate deletion decision is approved.
- `.env.example` contains placeholders only. Do not create or point `.env.local` at either existing project. After a new non-production project is separately approved, place only its URL and publishable key in ignored `.env.local`.
- `scripts/check-env-isolation.mjs` permits only an exact Supabase project URL whose ref is neither Production nor legacy Test; it rejects spoofed hostnames and secret/service-role keys. This guard does not itself constitute approval of a new project.
- The Development Worker `ms-factory-erp-dev` was previously connected to legacy Test; do not use or deploy it until its bindings are reconfigured to a separately approved development project and verified.
- The Production Worker `ms-factory-erp` remains connected to Production and must not be used for development or acceptance tests.

## Database safety

- Read-only inspection of Production is allowed for reconciliation and diagnostics; no test transactions, imports, schema changes or writes.
- Read-only inspection of legacy Test may be used only to preserve and reconcile its existing migration/data history; do not apply migrations or run acceptance tests there without a separate explicit approval.
- Do not reset, truncate, reseed, delete or overwrite Test data. Preserve the project until Production verification and a separate retirement decision.
- Do not apply migrations to Production or deploy the Production Worker without a separate explicit approval.
- Supabase project refs are immutable routing identifiers; changing a display name does not change the project ref or API URL.

## Current blockers

- A dedicated non-production Supabase project must be provisioned and approved before live E2E tests, migrations validation, or Dev Worker deployment.
- Production migration history and security fixes are tracked in the production-readiness checklist and delivery roadmap.
- The legacy Test migration reconciliation report is historical evidence only; it is not an instruction to migrate or reuse Test.
