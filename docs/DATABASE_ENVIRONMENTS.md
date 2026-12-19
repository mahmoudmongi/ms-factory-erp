# MS Factory ERP — Database Environment Registry

| Role | Requested display name | Immutable Supabase project ref | Supabase URL | Allowed use |
|---|---|---|---|---|
| Production | `MS-Factory-ERP` | `kgnucuzqiauufyiageez` | `https://kgnucuzqiauufyiageez.supabase.co` | Live production data only |
| Test | `ms-factory-erp-Test` | `zscquwqjcjdzswbwzvsc` | `https://zscquwqjcjdzswbwzvsc.supabase.co` | Local development, test runs, previews and experimental migrations |

## Routing rules

1. Production Worker `ms-factory-erp` must connect only to Production.
2. Development Worker `ms-factory-erp-dev`, local `.env.local`, previews and test tooling must connect only to Test.
3. Validate immutable project refs in URLs/connection strings. Never infer the target from the display name.
4. Never run migrations, destructive SQL, imports or test fixtures against Production without separate explicit approval.
5. GitHub Actions migration secret: `TEST_DATABASE_URL`; it must target `zscquwqjcjdzswbwzvsc`.
6. GitHub Actions backup secret: `PRODUCTION_DATABASE_URL`; the backup script requires `EXPECTED_SUPABASE_PROJECT_REF=kgnucuzqiauufyiageez`.
7. Historical QA/Production labels in dated logs describe the roles at that time. Preserve them; do not rewrite historical audit facts.

## Naming limitation

Supabase project refs, database hosts and API URLs are generated identifiers and do not change when the dashboard display name changes. The connected Supabase management actions in this session do not expose a project-rename operation. Set the display names in Supabase Dashboard to `MS-Factory-ERP` (Production) and `ms-factory-erp-Test` (Test), without changing the refs or URLs.
