# MS Factory ERP — Database Environment Registry

| Role | Display name | Supabase project ref | Status | Allowed use |
|---|---|---|---|---|
| Production | `MS-Factory-ERP` | `kgnucuzqiauufyiageez` | Active | Live production operations and guarded backups only |
| QA / Test | `ms-factory-erp-Test` | `zscquwqjcjdzswbwzvsc` | Active, approved as the single QA/Test environment | Local development, previews, migrations and synthetic acceptance tests with controlled data |

**Important:** QA and Test are two names for the same Supabase project. They are not separate environments. Do not create a replacement project or retire this project as part of this work.

## Development environment policy

- The only approved non-production database is QA/Test, project ref `zscquwqjcjdzswbwzvsc`.
- The Production project `kgnucuzqiauufyiageez` is forbidden for local development, previews, test fixtures and acceptance transactions.
- `.env.example` contains placeholders only. Put the QA/Test URL and its publishable key in ignored `.env.local`; never commit real keys or database credentials.
- `scripts/check-env-isolation.mjs` permits only the approved QA/Test project and explicitly rejects Production and any unapproved Supabase project.
- The Development Worker `ms-factory-erp-dev` may be used only after its current bindings are verified to point to QA/Test. Do not deploy it until that verification and a review of the deployment diff are complete.
- The Production Worker `ms-factory-erp` remains connected to Production and must not be used for development or acceptance tests.

## Database safety

- Read-only inspection of Production is allowed for reconciliation and diagnostics; no test transactions, imports, schema changes or writes.
- Migrations and synthetic acceptance tests may target QA/Test only, after checking project ref, current migration history, backup/restore status and existing data.
- QA/Test contains existing records. Do not reset, truncate, reseed, delete or overwrite its data. Use isolated synthetic fixtures in transactions with rollback and unique identifiers; if rollback cannot be guaranteed, stop.
- Do not apply migrations to Production or deploy the Production Worker without a separate explicit approval.
- Supabase project refs are immutable routing identifiers; changing a display name does not change the project ref or API URL.
