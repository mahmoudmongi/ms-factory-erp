# MS Factory ERP — Database Environment Registry

| Role | Display name | Immutable Supabase project ref | API URL | Allowed use |
|---|---|---|---|---|
| Production | `MS-Factory-ERP` | `kgnucuzqiauufyiageez` | `https://kgnucuzqiauufyiageez.supabase.co` | Live production operations and backups |
| Test | `ms-factory-erp-Test` | `zscquwqjcjdzswbwzvsc` | `https://zscquwqjcjdzswbwzvsc.supabase.co` | Local development, previews, tests and experimental migrations |

- Production Worker `ms-factory-erp` must use Production only.
- Development Worker `ms-factory-erp-dev`, local `.env.local`, and previews must use Test only.
- GitHub migration secret: `TEST_DATABASE_URL`, guarded against any project other than Test.
- GitHub backup secret: `PRODUCTION_DATABASE_URL`, guarded by `EXPECTED_SUPABASE_PROJECT_REF=kgnucuzqiauufyiageez`.
- Never run migrations, destructive SQL, imports or test fixtures against Production without separate explicit approval.
- Supabase project refs and API URLs are immutable routing identifiers; changing a display name does not change them.
- Historical QA/Production references in dated audit sections remain historical facts and should not be rewritten.
