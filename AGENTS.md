# AGENTS.md — ms-factory-erp

Arabic-first ERP (React 19 + TypeScript + Vite + Supabase on Cloudflare Workers). One app, not a monorepo. Code identifiers are English; UI copy and docs are Arabic; RTL for Arabic, LTR for English.

## Commands

- `npm ci` — install (Node 20+).
- `npm run dev` — Vite dev server.
- `npm run typecheck` — `tsc -b --pretty`; use for fast feedback.
- `npm run build` — `tsc -b && vite build`. **Gotcha:** `prebuild` runs `npm run check:all` (~60+ static contract scripts), so a full build can fail on a contract check, not TypeScript.
- `npm run preview` — preview the built app.
- `npm run test:db` — `node --test tests/db/*.test.mjs` (PGlite). Safe: replays all migrations in-process, never connects to QA/Prod Supabase.
- Single DB test: `node --test tests/db/<name>.test.mjs`.
- Edge Functions in `supabase/functions/` are **Deno**, not covered by `npm run typecheck`. CI runs `deno check --config supabase/functions/deno.json supabase/functions/<name>/index.ts` on each; run it after editing them.
- Focused UI checks: `npm run check:ui`, `check:operations`, `check:inventory`, etc. — all in `scripts/check-*.mjs`. These are static source-contract checks, **not** browser E2E.
- CI (`.github/workflows/ci.yml`) enforces: `check:all` → `npm audit --audit-level=high` → `npm run build`, plus Deno edge-functions and db-invariants jobs.

## Environment & boundaries

- Copy `.env.example` → `.env.local`; set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. **Never** put `service_role` or secrets in `VITE_*` variables.
- QA Supabase project: `kgnucuzqiauufyiageez`. Dev Worker: `ms-factory-erp-dev` via `wrangler.dev.jsonc`.
- Dev deploy: `npm run build` then `npx wrangler deploy --config wrangler.dev.jsonc`. **Never** use `wrangler.jsonc` (prod worker) in the dev cycle.
- **Work on `development-next` only.** Do **not** modify `main`, Production, or prod Supabase (`zscquwqjcjdzswbwzvsc`) without separate explicit approval.
- **Do not create a git branch without prior explicit user approval** (`PROJECT_RULES.md` rule 11).
- Project is **not production-ready**; never insert demo/seed balances into production.
- `PROJECT_RULES.md` is binding. Record business decisions and verification in `PROJECT_LOG.md`; current status lives in `docs/DELIVERY_ROADMAP.md`.

## Architecture

- Entry: `src/main.tsx` → `src/App.tsx` (shell, `?page=` routing, theme/language, permission gating).
- Feature pages: `src/modules/<area>/<Area>Page.tsx`; shared UI in `src/components/`; helpers in `src/lib/`.
- Supabase client: `src/lib/supabase.ts`; scope/permissions: `src/lib/erp.ts`.
- CSS load order is fixed: `styles.css` → `mobile-ux-overrides.css` → `ux-polish.css` (`src/main.tsx`).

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

- `check:*` scripts are static source-contract checks, **not** browser E2E. UI work still needs a real browser pass.
- A new migration must replay on a clean DB: any object that only exists live (auth/storage schemas, `wallet_accounts`, `fixed_assets`, Manager.io import tables, permissions like `accounting.journal.post`) needs a shim in `tests/db/shims.sql` / `shims-post.sql`, or `npm run test:db` fails. Four Manager.io-data-dependent migrations are intentionally skipped on clean DB.
- Treat these shared files as sequential-edit zones: `src/App.tsx`, `src/ux-polish.css`, `PROJECT_RULES.md`, `PROJECT_LOG.md`, `package.json`/`package-lock.json`.
- Dashboard data is cached ~120s keyed by user/org/branch/date range; use `getOrLoadCached` / `invalidateQueryCache` and the realtime hook instead of duplicate fetches.
- Sales orders and draft invoices have no stock/accounting effect until approved/posted — do not assume saving is posting.
