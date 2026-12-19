# MS Factory ERP — Database Environment Registry

| Role | Display name | Supabase project ref | Status | Allowed use |
|---|---|---|---|---|
| Production | `MS-Factory-ERP` | `kgnucuzqiauufyiageez` | Active | Live production operations and guarded backups only |
| QA/Test | `ms-factory-erp-Test` | `zscquwqjcjdzswbwzvsc` | Active; **explicitly approved by the user on 2026-12-19 for controlled migrations and write tests** | Controlled migration validation, synthetic transactional tests with rollback, and E2E test preparation; preserve existing data |

**Important:** QA and Test are the same Supabase project. The user explicitly authorized its use on 2026-12-19 for controlled migrations and write tests. This authorization does not permit reset, truncate, reseed, deletion, bulk migration replay, or modification of existing business records. Use only individually reviewed migrations and synthetic fixtures inside transactions that roll back. Do not use the QA/Test database as a public preview target.

## Development environment policy

- QA/Test is the approved non-production test database for this project under the user's explicit authorization dated 2026-12-19. No third database is to be created unless separately requested.
- The Production project `kgnucuzqiauufyiageez` is forbidden for local development, previews, test fixtures and acceptance transactions.
- The QA/Test project `zscquwqjcjdzswbwzvsc` may be used for reviewed migrations and controlled write tests. Existing data must be preserved; no reset/truncate/reseed or destructive data migration is allowed without separate approval.
- `.env.example` contains placeholders only. For controlled local tests, `.env.local` may point to QA/Test only when MSF_ALLOW_QA_TEST_DATABASE=1 is explicitly set. Use only the publishable key; never use Production or a service-role key.
- `scripts/check-env-isolation.mjs` always rejects Production and permits the exact QA/Test project only with MSF_ALLOW_QA_TEST_DATABASE=1; it rejects spoofed hostnames, URL credentials and secret/service-role keys.
- The Development Worker `ms-factory-erp-dev` was previously connected to legacy Test; do not use or deploy it until its bindings are reconfigured to a separately approved development project and verified.
- The Production Worker `ms-factory-erp` remains connected to Production and must not be used for development or acceptance tests.

## Database safety

- Read-only inspection of Production is allowed for reconciliation and diagnostics; no test transactions, imports, schema changes or writes.
- QA/Test writes are authorized only for individually reviewed migrations and synthetic test transactions with rollback. Do not modify existing business rows as test fixtures.
- Do not reset, truncate, reseed, delete or overwrite Test data. Preserve the project until Production verification and a separate retirement decision.
- Do not apply migrations to Production or deploy the Production Worker without a separate explicit approval.
- Supabase project refs are immutable routing identifiers; changing a display name does not change the project ref or API URL.

## Current blockers

- Reconcile the remaining migration drift before applying any further migrations; use QA/Test only for reviewed migrations and rollback-contained synthetic tests. Do not point a public preview or deployed Worker at QA/Test.
- Production migration history and security fixes are tracked in the production-readiness checklist and delivery roadmap.
- The migration reconciliation report is a historical baseline. The user's 2026-12-19 authorization permits individually reviewed migrations and rollback-contained synthetic tests on QA/Test; it does not permit bulk replay, destructive data migrations, public previews or Worker deployments to QA/Test.
