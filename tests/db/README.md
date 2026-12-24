# Database accounting + RLS invariants

These tests replay the entire `supabase/migrations` history on a disposable,
in-process Postgres engine ([PGlite](https://github.com/electric-sql/pglite)).
They never connect to a Supabase project, so they cannot write to QA or Production.

Run locally:

```bash
npm ci
npm run test:db
```

## What is covered

- Every migration is applied in order; an unappliable migration fails the suite.
- Every `public` table has RLS enabled (except the test-only shim tables listed below).
- `authenticated` has no direct `INSERT` on `public.stock_movements` — balances
  must be derived through the posting RPCs.
- Journal posting rejects unbalanced lines, a missing/closed period, and a
  second post of an already posted journal (with the expected SQLSTATEs).
- A branch-scoped accountant cannot read another branch's journals.
- External operation stages (embroidery / printing sent to a contractor):
  create → dispatch → receive, cost posted to the production order, guards for
  over-dispatch, over-receive, and a contractor from another organization.
- E-wallet columns/views exist and are `security_invoker`; all `SECURITY DEFINER`
  functions pin a `search_path`.
- Returns and payroll RPCs are not executable by `anon`; RLS is enabled on
  their tables; return lines enforce `accepted + rejected = returned`.
- Login rate limiting is service-only: an HMAC username+IP key is incremented
  atomically, blocks after five failed attempts, returns retry seconds, resets on
  success, and purges hashed IP rows older than 24 hours after block expiry.

## Why `shims.sql` / `shims-post.sql` exist

Several objects that exist in the live Supabase project were created outside the
committed migration history, so a clean database cannot replay all migrations:

- Supabase-managed: roles `anon` / `authenticated` / `service_role`, schema `auth`
  (`auth.users`, `auth.uid()`), schema `storage` (`buckets`, `objects`).
- Live-only tables/columns: `private.manager_import_*` and the wallet/rework
  columns on `cash_documents`, `cash_transfers`, `production_cost_entries`,
  `subcontract_job_costs`. (`wallet_accounts`, `fixed_assets` and
  `custom_field_*` are created by real migrations and are NOT shimmed.)
- Live-only permissions such as `accounting.journal.post` and `reports.view`.

`shims.sql` recreates these before migrations; `shims-post.sql` is applied just
before migration `20261208041000`, the first one that depends on them.

**Finding:** the four migrations listed in `DATA_DEPENDENT_MIGRATIONS` assert
facts about Manager.io import data that exists only in the live project. They
are skipped on a clean database and should be tracked as a reproducibility gap.

`pgcrypto` is not available in the WASM engine; the harness strips its
`create extension` line because `gen_random_uuid()` is core in PostgreSQL 13+.
