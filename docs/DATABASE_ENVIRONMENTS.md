# MS Factory ERP — Database Environment Registry

| Role | Display name | Immutable Supabase project ref | API URL | Allowed use |
|---|---|---|---|---|
| Production | `MS-Factory-ERP` | `zscquwqjcjdzswbwzvsc` | `https://zscquwqjcjdzswbwzvsc.supabase.co` | Live production operations and backups |
| Test | `ms-factory-erp-Test` | `kgnucuzqiauufyiageez` | `https://kgnucuzqiauufyiageez.supabase.co` | Local development, previews, tests and experimental migrations |

- Production Worker `ms-factory-erp` must use Production only.
- Development Worker `ms-factory-erp-dev`, local `.env.local`, and previews must use Test only.
- GitHub migration secret: `TEST_DATABASE_URL`, guarded against any project other than Test.
- GitHub backup secret: `PRODUCTION_DATABASE_URL`, guarded by `EXPECTED_SUPABASE_PROJECT_REF=zscquwqjcjdzswbwzvsc`.
- Never run migrations, destructive SQL, imports or test fixtures against Production without separate explicit approval.
- Supabase project refs and API URLs are immutable routing identifiers; changing a display name does not change them.
- Historical QA/Production references in dated audit sections remain historical facts and should not be rewritten.

> **2026-12-24 — role swap:** the two roles above were exchanged (the former Test project holds the live data and is now Production). The repository (workflows, scripts, this registry) already reflects the new mapping and is committed locally. Still required, in order: swap the two GitHub database secrets, rename/configure the projects in the Supabase dashboard, deploy both Workers with the new build env, and run the live acceptance checks in `docs/ENVIRONMENT_SWAP_2026-12-24.md`. Until then the deployed Production Worker still points at the old project.
