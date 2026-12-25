# MS Factory ERP — Database Environment Registry

| Role | Display name | Immutable Supabase project ref | API URL | Allowed use |
|---|---|---|---|---|
| Production | `MS-Factory-ERP` | `zscquwqjcjdzswbwzvsc` | `https://zscquwqjcjdzswbwzvsc.supabase.co` | Live production operations and backups |
| Test | `MS-Factory-ERP-QA` | `kgnucuzqiauufyiageez` | `https://kgnucuzqiauufyiageez.supabase.co` | Local development, previews, tests and experimental migrations |

- Production Worker `ms-factory-erp` must use Production only.
- Development Worker `ms-factory-erp-dev`, local `.env.local`, and previews must use Test only.
- GitHub migration secret: `TEST_DATABASE_URL`, guarded against any project other than Test.
- GitHub backup secret: `PRODUCTION_DATABASE_URL`, guarded by `EXPECTED_SUPABASE_PROJECT_REF=zscquwqjcjdzswbwzvsc`.
- Never run migrations, destructive SQL, imports or test fixtures against Production without separate explicit approval.
- Supabase project refs and API URLs are immutable routing identifiers; changing a display name does not change them.
- Historical QA/Production references in dated audit sections remain historical facts and should not be rewritten.

> **2026-12-25 — role swap applied:** the repository, GitHub database secrets and both Workers now use the mapping above: Production `ms-factory-erp` → `zscquw…`, Test `ms-factory-erp-dev` → `kgnuc…`. Supabase Auth is configured for both projects. Remaining setup is limited to Test Storage/Realtime/pg_cron and QA-data cleanup; track it in `docs/ENVIRONMENT_SWAP_2026-12-24.md` and `docs/SUPABASE_CUTOVER_CHECKLIST_2026-12-25.md`.
