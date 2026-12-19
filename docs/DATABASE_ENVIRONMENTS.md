# MS Factory ERP — Database Environment Registry

| Role | Display name | Supabase project ref | Status | Allowed use |
|---|---|---|---|---|
| Production | `MS-Factory-ERP` | `kgnucuzqiauufyiageez` | Active | Live production operations and guarded backups only |
| Former Test | `ms-factory-erp-Test` | `zscquwqjcjdzswbwzvsc` | Scheduled for retirement | Do not use for local development, previews, migrations, or tests |

## Development environment policy

- No active non-production Supabase project is currently designated.
- Local development must remain unconfigured until a dedicated non-production Supabase project is provisioned and approved.
- `.env.example` contains placeholders only. Put approved local credentials in ignored `.env.local`; never commit them.
- `scripts/check-env-isolation.mjs` rejects both the Production project and the former Test project.
- The Development Worker `ms-factory-erp-dev` was previously configured for the former Test project. Do not deploy to it or treat it as a valid acceptance environment after that database is retired.
- The Production Worker `ms-factory-erp` remains connected to Production and must not be used for development or acceptance tests.

## Database safety

- Never run migrations, destructive SQL, imports, test fixtures, or acceptance transactions against Production without separate explicit approval.
- No migration workflow is provided for the former Test project.
- A replacement non-production project must be created and approved before any live database migration or end-to-end acceptance testing.
- Supabase project refs are immutable routing identifiers; changing a display name does not change the project ref or API URL.
