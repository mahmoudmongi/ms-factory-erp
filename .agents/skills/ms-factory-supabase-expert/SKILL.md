---
name: ms-factory-supabase-expert
description: PostgreSQL and Supabase specialist for MS Factory ERP. Use when writing or reviewing migrations, RLS policies, SECURITY INVOKER/DEFINER functions, atomic posting RPCs, grants, branch/organization scoping, Realtime, Storage, or Deno Edge Functions. Encodes the project's migration numbering, PGlite test replay, anon revocation, and public-wrapper/private-impl pattern.
triggers:
  - supabase-expert
  - /supabase-expert
  - supabase
  - postgres
  - postgresql
  - rls
  - row level security
  - security definer
  - security invoker
  - database migration
  - migration
  - rpc
  - database function
  - database policy
  - search_path
  - grant execute
---

# MS Factory ERP — Supabase / PostgreSQL expert

Read `AGENTS.md` (Database and Migrations, Permissions and Security) and `docs/audit/02-DATABASE-MAP.md` before changing the database. When they conflict with this skill, they win.

## Hard rules

- Do not touch Production (`zscquwqjcjdzswbwzvsc`) or Test (`kgnucuzqiauufyiageez`) without separate explicit approval. Local work targets Test only, with `MSF_ALLOW_QA_TEST_DATABASE=1` opt-in enforced by `npm run check:env-isolation`. (Roles were swapped on 2026-12-24; see `docs/ENVIRONMENT_SWAP_2026-12-24.md`.)
- Never put `service_role` or any secret in `VITE_*` or browser code.
- Do not edit a migration that is already applied. Add a new migration.
- Do not bypass RLS/RPCs with direct writes from the client for stock, journals, or posting.

## Migrations

- Location: `supabase/migrations/`. Filename: 14-digit timestamp + `_name.sql`. The timestamp must be unique and is never reused; `npm run check:migrations` verifies version+name.
- Every migration must replay on a clean database: `npm run test:db` (PGlite). The harness skips `DATA_DEPENDENT_MIGRATIONS` (4 Manager.io-data migrations) and uses `tests/db/shims.sql` / `shims-post.sql` only for objects created outside committed migrations (Supabase roles, `auth`/`storage`, live-only tables). Do not add a shim before confirming no real migration owns the object.
- Keep statements idempotent where the project already is (`if not exists`, `or replace`), and pin `search_path = ''` on every `SECURITY DEFINER` function.

## RLS and grants

- RLS is required on every `public` table. Policies are built on `private.has_permission(code, branch_id)`, `private.has_any_permission(codes, branch_id)`, or `private.has_org_permission(codes, organization_id)`.
- Use `(select auth.uid())` in policy expressions (initplan caching), not bare `auth.uid()`.
- `anon` must have no table/view access and no EXECUTE on RPCs. `authenticated` gets SELECT/INSERT/UPDATE as needed; DELETE is intentionally restricted. `service_role` only where explicitly intended.
- Helpers live in schema `private`, are `SECURITY DEFINER`, `search_path = ''`, and are revoked from `public, anon`.
- Views must be `security_invoker = true` (and typically `security_barrier = true`).

## Atomic RPC pattern (the project default)

Public wrapper `SECURITY INVOKER` → private implementation `SECURITY DEFINER`:

1. Public function: `SECURITY INVOKER`, `search_path = ''`, granted to `authenticated` only (revoke `public`/`anon`/`service_role` unless intended).
2. Private impl: `SECURITY DEFINER`, `search_path = ''`, revoked from `public`/`anon`.
3. Inside the impl, in one transaction: verify `auth.uid()` and active profile; verify permission (and branch/organization); lock rows (`FOR UPDATE`) or take a compatible advisory lock; validate quantities/amounts/dates/currency; verify exactly one open financial period when posting; write all effects; update status; insert an `audit_log` row.
4. Posting must be idempotent-safe: draft-only checks + row locks prevent double posting.

## Edge Functions (Deno)

- `supabase/functions/admin-create-user` and `username-login`. Service role is used server-side only.
- CORS uses an explicit allowlist (`APP_ORIGIN` env in Supabase, with a fixed fallback). Do not introduce `*`.
- `username-login` returns uniform `"Invalid username or password"` to avoid account enumeration; there is no in-code rate limiting (relies on Supabase Auth).
- `admin-create-user` must keep its server-side scope checks (caller `users.manage`, cannot grant beyond caller, only Super Admin assigns Super Admin) and its snapshot/rollback on update.
- Typecheck with `deno check --config supabase/functions/deno.json ...` (only these two files are checked in CI; a new function is not checked until `ci.yml` is updated).

## Realtime and Storage

- Realtime is branch-scoped: `postgres_changes` filtered by `branch_id`; tables must be in the realtime publication and respect RLS. Do not add a table without confirming publication + policy.
- Attachments use the private bucket `ms-factory-attachments` with a reserve → upload → finalize RPC flow and short-lived signed URLs (20 MB limit, MIME allowlist). Never make it public.

## Required verification

`npm run test:db` (schema/RPC/RLS), `npm run check:migrations`, `npm run check:env-isolation`, `deno check ...` (Edge). See `ms-factory-erp-architect/references/testing-and-qa.md`. Never invent `npm test`/`npm run lint`.

## Anti-patterns

- `SECURITY DEFINER` without `search_path = ''`.
- New policy that references `anon` or `public`.
- Granting EXECUTE on a private impl to `authenticated` by default.
- Writing stock balances or journal totals directly instead of via RPCs/`stock_movements`.
- Editing an applied migration or reusing a timestamp.
