# AGENTS.md — ms-factory-erp

Arabic-first ERP (React 19 + TypeScript + Vite; Supabase backend; built `dist/` served as Cloudflare Workers static assets). One app, not a monorepo. Code identifiers are English; UI copy and docs are Arabic; `ar` is RTL/default, `en` is complete LTR. `PROJECT_RULES.md` is binding — read it before changing anything.

## Commands

- `npm ci` — install (Node 20+; CI pins Node 20).
- `npm run dev` — Vite dev server. `npm run preview` — preview the built app.
- `npm run typecheck` — `tsc -b --pretty`; fast feedback. TS is strict (`noUnusedLocals`/`noUnusedParameters`), so unused code fails the build.
- There is **no `lint` or frontend unit-test script** — do not invent `npm run lint`/`npm test`.
- `npm run build` — `tsc -b && vite build`, but `prebuild` first runs `npm run check:all` (57 chained `scripts/check-*.mjs` static contract checks), so a build can fail on a contract check, not TypeScript.
- Single contract check: `npm run check:<name>` (e.g. `check:ui`, `check:operations`, `check:inventory`, `check:css-conflicts`; full list in `package.json`). These are source-contract checks, **not** browser E2E.
- `npm run test:db` — `node --test tests/db/*.test.mjs` (PGlite). Safe: replays `supabase/migrations` in-process on a disposable Postgres, never connects to QA/Prod. The 4 migrations in `DATA_DEPENDENT_MIGRATIONS` (`tests/db/harness.mjs`) are skipped — they depend on live Manager.io data. Single test: `node --test tests/db/<name>.test.mjs`.
- Edge Functions in `supabase/functions/` are **Deno**, not covered by `npm run typecheck`. After editing them run CI's exact check: `deno install --config supabase/functions/deno.json` then `deno check --config supabase/functions/deno.json supabase/functions/admin-create-user/index.ts supabase/functions/username-login/index.ts`. CI hardcodes those two files — a new function is not checked until `.github/workflows/ci.yml` is updated.
- CI (`.github/workflows/ci.yml`) order: `check:all` → `npm audit --audit-level=high` → `npm run build` (which re-runs `check:all` via `prebuild`), plus separate Deno edge-functions and db-invariants (`check:env-isolation` + `test:db`) jobs.

## Environment & boundaries

- Copy `.env.example` → `.env.local`; set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. **Never** put `service_role` or secrets in `VITE_*` variables.
- Run `npm run check:env-isolation` before applying migrations or deploying: it fails if an env file points at Production. (It exists because 26 migrations were once applied to Prod instead of QA — see `scripts/check-env-isolation.mjs`.)
- QA Supabase project: `kgnucuzqiauufyiageez`. Dev Worker: `ms-factory-erp-dev` via `wrangler.dev.jsonc`.
- Dev deploy: `npm run build` then `npx wrangler deploy --config wrangler.dev.jsonc`. **Never** use `wrangler.jsonc` (prod worker `ms-factory-erp`) in the dev cycle.
- **Work on `development-next` only.** Do **not** modify `main`, Production, or prod Supabase (`zscquwqjcjdzswbwzvsc`) without separate explicit approval.
- **Do not create a git branch (or parallel-agent worktree) without prior explicit user approval** (`PROJECT_RULES.md` rule 11 + parallel-agent rules: one agent per worktree/folder, shared files edited only by one integrator).
- Project is **not production-ready**; never insert demo/seed balances into production.
- Record business decisions and *actual* verification in `PROJECT_LOG.md` (no fix counts as solved without a documented real test); current status lives in `docs/DELIVERY_ROADMAP.md`.

## Architecture

- Entry: `src/main.tsx` → `src/App.tsx` (shell; manual `?page=` routing via `history.pushState` — no router library; theme/language; permission gating). Feature pages are `lazy()`-loaded and stay mounted (hidden) once opened/warmed (`warmPageKeys`/`openPageTabs`), so guard timers/subscriptions/effects that must only run on the visible page.
- Feature pages live in `src/modules/<area>/` (some areas have several `*Page.tsx`, e.g. `trading/`, `production/`); shared UI in `src/components/`; helpers in `src/lib/`.
- Supabase client (typed `Database`, `null` when env is unconfigured): `src/lib/supabase.ts`. Always resolve org/branch scope via `getErpScope()` in `src/lib/erp.ts` — never hardcode an organization/branch or assume "MAIN"; it derives scope from the signed-in user's branch grants.
- i18n: add new strings to **both** `ar` and `en` in `src/i18n.ts` (`ar` is default and defines `TranslationKey`).
- CSS load order is fixed: `src/styles.css` → `src/mobile-ux-overrides.css` → `src/ux-polish.css` (`src/main.tsx`).

## Data invariants

- Stock balances derive from `stock_movements`; **never** update a balance directly.
- Post documents **only** through atomic RPCs (permissions, quantities, open period, one transaction).
- **RLS is required** on every public table; posting/approval is audited. Respect the read-only (`data-readonly`) mode.

## Design

- **Read `docs/DESIGN_FOUNDATION.md` before any UI change.** The approved design basis is the new sales-invoice modal (`.invoice-entry-modal`); unify other entry modals to it.
- Buttons are semantic, not per-screen: export Excel = soft green, clear filters = pink, sign out = pink/red, active `.selected` = solid blue, save/post/add = primary blue. Document actions always print → share PDF → close, with text labels.
- **CSS: one owner per (`@media` + selector + property).** Never add an override layer or leave shadowed declarations. `npm run check:css-conflicts` must pass.
- Arabic default/RTL; English complete/LTR. Font is Times New Roman + Arabic fallbacks; changing it needs explicit approval.
- Phone breakpoint is 760px: registers become cards (no horizontal scroll), totals stick, safe-area is respected. Test at 390px, 902px, 1440px.

## Gotchas

- A new migration must replay on a clean DB (`npm run test:db`): give it a unique, ascending timestamp prefix (never reuse one — parallel work can collide, see `PROJECT_RULES.md`). Objects that exist only live need a shim in `tests/db/shims.sql` / `shims-post.sql` (applied just before `20261208041000_consolidate_quality_read_policies.sql`): Supabase-managed roles and `auth`/`storage` schemas, `private.manager_import_*` tables, live-only permissions (e.g. `accounting.journal.post`), and the wallet/rework columns added in `shims-post.sql`. **Do not** shim `wallet_accounts`, `fixed_assets`, or custom fields — they now have real migrations, and a shim table would mask drift (see comment in `shims.sql`). The 4 Manager.io-data-dependent migrations in `DATA_DEPENDENT_MIGRATIONS` are skipped on a clean DB.
- Treat these shared files as sequential-edit zones (single integrator, never parallel): `src/App.tsx`, `src/ux-polish.css`, `PROJECT_RULES.md`, `PROJECT_LOG.md`, `package.json`/`package-lock.json`.
- Query cache (`src/lib/queryCache.ts`): keys **must** include the authenticated scope (user/org/branch) or data leaks across scopes. Defaults are 5 min TTL / 24 h stale-while-revalidate, but the dashboard overrides with `ttlMs: 120_000` under `erp-dashboard:<userId>:<orgId>:<branchId>:` keys — reuse `getOrLoadCached` / `invalidateQueryCache` and the realtime hook instead of adding duplicate fetches.
- Sales orders and draft invoices have no stock/accounting effect until approved/posted — do not assume saving is posting.
- PWA service worker (`public/sw.js`) registers only in production builds and caches only the app shell + versioned `/assets/` — never Supabase/auth/RPC responses, and there is no offline posting. Do not debug it via `npm run dev`.
- Shell/search safety (learned 2026-12-14 from a 58.7 GB runaway `node -e` output in this project): never write a search loop that can fail to advance its index - after `indexOf(needle, i)` always continue from `i + needle.length` (or `i + 1`), and add an iteration cap. Cap ad-hoc search/print output (`rg -m`, `Select-Object -First N`, slice limits) instead of printing unbounded matches, and prefer the dedicated grep/read tools over ad-hoc `node -e` scanners. If a shell command times out or is moved to the background, immediately check its `.out` file size and free disk space; if output keeps growing unboundedly, kill the whole process tree (PowerShell wrapper + child node) instead of letting it fill the disk.
