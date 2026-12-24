# MS Factory ERP — Testing & QA reference

This is the shared verification policy for all MS Factory ERP skills. It reflects the repository as it exists; do not invent commands.

## Commands that exist

- `npm ci` — install from lockfile (Node 20+; no `engines` field is declared).
- `npm run dev` — Vite dev server (`host: 0.0.0.0`).
- `npm run typecheck` — `tsc -b --pretty` (strict).
- `npm run check:all` — runs **74** sequential `scripts/check-*.mjs` contract checks (verified 2026-12-24; `check:all` itself is the runner, 75 `check:*` scripts total).
- `npm run check:<name>` — one contract check by name from `package.json`.
- `npm run test:db` — `node --test tests/db/*.test.mjs` on **PGlite** (replays every migration on an in-memory Postgres; never connects to QA/Production).
- `npm run build` — `tsc -b && vite build`; `prebuild` runs `check:all` first, so a contract breach fails the build.
- `npm run check:env-isolation` — fails if `.env.example`/`.env.local` point at Production or an unapproved project.
- Deno Edge Functions: `deno install --config supabase/functions/deno.json` then `deno check --config supabase/functions/deno.json supabase/functions/admin-create-user/index.ts supabase/functions/username-login/index.ts`.

## Commands that DO NOT exist — never invent them

- `npm test`, `npm run lint`, `npm run test:unit`, `npm run e2e`, `vitest`, `jest`, `playwright`.

## What each layer covers

- `test:db` (PGlite): every migration applies; RLS on public tables; no direct `INSERT` on `stock_movements`; unbalanced journal rejected (23514); duplicate post rejected (22023); closed/missing period rejected; branch isolation; `accepted + rejected = returned`; `SECURITY DEFINER` functions pin `search_path`; wallet views are `security_invoker`; anon cannot execute payroll/return RPCs.
- `scripts/check-*.mjs`: static/text contract assertions over source and migrations (pagination, cache keys, printable A4, WhatsApp sharing, sorting, CSS conflicts, migrations naming, env isolation, etc.). Passing them is necessary but not proof of runtime behavior.
- `supabase/tests/*.sql`: manual SQL gates, not executed in CI. Run by hand when touching the related behavior.
- CI `.github/workflows/ci.yml`: `build` (check:all → manual purchase test → `npm audit --audit-level=high` → build), `edge-functions` (Deno check), `db-invariants` (env isolation + `test:db`).

## How to verify a change (practical order)

1. `npm run typecheck`.
2. The single most relevant `npm run check:<name>`; then `npm run check:all` before calling it done.
3. `npm run test:db` if you touched schema, RLS, RPCs, or posting logic.
4. `deno check ...` if you touched Edge Functions.
5. `npm run build` only after the above pass.
6. For behavior, test the full path (create → approve → post → view/print/export) and the rejection cases (no permission, closed period, insufficient stock, duplicate). PGlite cannot prove live UI behavior.

## Honesty rule

If a command was not run (for example, dependencies are not installed), say so and do not claim success. Record what ran and its result in `PROJECT_LOG.md` per the repository rules.
