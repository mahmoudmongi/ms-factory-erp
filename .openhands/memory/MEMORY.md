## CRM module (2026-12-30)
- `src/modules/crm/` (7 tabs) + migrations `20261230310000_crm_leads_telesales` (applied on Test) and
  `20261230320000_crm_helper_privileges` (written, **not applied anywhere yet** — needs owner approval).
  The second one revokes the implicit PUBLIC grant on `private.crm_norm_*` and adds the missing
  `has_org_permission` guard to the duplicate search (any authenticated user could read another
  organization's lead names/phones before it).
- Guard contract: a private function whose body contains `auth.uid()`/`has_permission` must NOT be in
  the frozen list of `tests/db/private-schema-surface.test.mjs`.
- Local state: commit `e5565631` on `main`, not pushed. Local suite = 233 db tests, 80 checks, all green.

## Layout facts that keep biting (2026-12-28)
- `@media (min-width:761px)` used to force `td > .catalog-actions` to `flex-wrap: nowrap`,
  which stretched tables with many row actions to ~2,100px inside `.panel.catalog-table-panel`
  (`overflow-x:hidden`) — columns and buttons were unreachable at 902px. Fixed to `wrap`.
- The owner rejects sideways scrolling to reach controls: phone section tab strips
  (`.inventory-tabs:not(.report-tabs)`) now wrap into 2–4 compact rows, and
  `.treasury-tab-actions` takes a full row (its search went 106px → 370px).
- A bare `<small>` in a 12px table cell renders at 10px (browser `smaller`); card layers
  now floor table-cell `small` at 11px (phone + tablet blocks, desktop untouched).
- Playwright sweep of 14 screens × 390/430/902/1440 on Test: after the fixes only 30–32px
  desktop-density action buttons remain flagged; zero console errors, zero HTTP ≥ 400.

# MS Factory ERP — project memory

> **Resume point for a new session:** `docs/project-knowledge/17-WORK-HANDOVER.md` (state, open items, rules).
> Detail lives in the daily logs — read `2026-12-25.md` first, then `2026-12-24.md`. This file is only the index.

## Repo shape
React 19 + Vite SPA (`src/`), Supabase/Postgres (`supabase/migrations/`, 498 files), manual `?page=` routing in
`src/App.tsx`, no state library. Work on `main` only; never open branches/PRs/worktrees.

## Environments (authoritative)
- Production = `MS-Factory-ERP` = `zscquwqjcjdzswbwzvsc`, Worker `ms-factory-erp`.
- Test = `MS-Factory-ERP-QA` = `kgnucuzqiauufyiageez`, Worker `ms-factory-erp-dev`.
- Both `TEST_DATABASE_URL` and `PRODUCTION_DATABASE_URL` resolve and are distinct (verified 2026-12-25);
  always print the ref before a write. No URLs/passwords in this file.

## How writes reach the databases
- No local DB credentials for writes: use the workflows —
  `test-migrate.yml` (one file per run; its concurrency **cancels** a run started too soon, so queue with a gap),
  `production-migrate.yml` (needs a successful `backup.yml` run id), `test-data-repair.yml`, `test-sql-read.yml`.
- Both migrate workflows now record the applied version in `supabase_migrations.schema_migrations`
  (`supabase/tools/record_migration_ledger.sql`). `supabase/tools/backfill_migration_ledger.sql` only inserts rows
  whose objects exist.
- `/tmp/pgq` scratch scripts (node + `pg`, installed outside the repo) are the fast read path; open
  `begin read only` unless the write is approved.

## Verification commands
- `npm run test:db` = replay of all migrations on PGlite + **167** tests (~272s, 4 shards in CI).
- `npm run check:all` = **75** contract checks (~2 min); `npm run typecheck`; `npm run build` (runs `check:all`).
- `npm run report:migration-drift` = read-only classification of every migration by live catalog objects
  (needs `npm install --no-save pg`). **`absent` is not proof** — later migrations drop and recreate objects.
- Fresh sandbox: `node_modules` may be empty → run `npm ci` before `test:db`.

## Durable traps
- `documents.document_type` for sales invoices is `sales_invoice` (not `sales`) — a `'sales'` probe reports zero rows.
- Before any manual 1200/2100 journal, check `purchase_returns`/`sales_returns`: imported returns already carry
  journals and `party_balances` counts their totals instead of those journals, so an extra journal double-books.
- Never "round" 1310: the books hold 17,606.2761 and 522,718.21 exactly (matching Manager's own figures).
- Inventory aging uses `stock_cost_layers.layer_date` = `stock_movements.movement_date`; a rebuild with `now()`
  pushes every layer into the 0-30 bucket, and a FIFO replay must carry a deficit when issues precede receipts.
- Balances come from `stock_movements` only; splitting one product across PUR and FG warehouses is what produced
  the negative FG balances.
- Amount + currency must be joined with U+00A0 (a normal space splits below ~70px in Chromium; U+2060 does not).
- Pages are lazy chunks: verifying a built string means scanning every chunk the page loaded, not the entry asset.
- Local `npm run build` has no Supabase URL without `.env.local` — visual checks need `preview-deploy.yml`.
- `npx tsc -b` can pass falsely after a previous success (incremental, emits nothing): use `tsc -b --force`.
- `React.lazy` receiving an undefined module namespace throws "reading 'default'", and the payload stays
  resolved-with-undefined, so the boundary retry never recovers. All page imports now go through
  `src/lib/lazyPage.ts`, which throws a `chunk-load` error naming the loader.
- `dashboard_recent_document_display` took `total` from lines (ignoring tax + purchase additional cost) while
  paid/outstanding came from `invoice_settlement_for_branch`; `20261227205000` makes the settlement engine the
  single owner.
- `check:party-balances-vouchers` requires the literal «قيد يومية» in the party statement labels.

## Financial periods (owner decision 2026-12-25)
- Exactly one open period; `renew_open_financial_periods` extends it to `Cairo today + headroom` (default 90 days,
  per-org `organizations.financial_period_headroom_days` 0..1825); the watchdog `*/30` writes `error_logs`.
- Manual close trims `end_date` to **Cairo** today via `private.erp_today()` (migration `20261225230000`); using
  UTC `current_date` broke `financial-period-renewal.test.mjs` between 22:00 and 24:00 UTC.
- Live check: 1 open period ending 2027-03-26; COA control accounts 1210/2240/7350 exist (the 2026-12-25 hardening
  closed those posting blockers).

## Migration ledger truth
- The ledger is **not** a reliable record of what is applied: Production 455 rows (186 matching repo stamps),
  Test 456 (49 matching) — the history was renumbered. Judge by objects (`pg_proc`/`information_schema`/`pg_trigger`).
- Object classification on Production: 391 applied, 18 partial (superseded policies / renamed `private.*_impl`),
  8 absent (one-off Manager import staging, replaced policies, one false alarm from a dynamic index loop),
  81 data-only. Details: `docs/MIGRATION_LEDGER_RECONCILIATION_2026-12-25.md`.

## Where the answers are
- Engineering study: `docs/project-knowledge/` (entry `PROJECT-MASTER-CONTEXT.md`) — descriptive only.
- UI review: `docs/UI_REVIEW_2026-12-25.md`; ledger reconciliation: `docs/MIGRATION_LEDGER_RECONCILIATION_2026-12-25.md`.
- Session detail and dead ends: `.openhands/memory/2026-12-25.md`, `.openhands/memory/2026-12-24.md`.

## Security wave 1 (applied to Test + Production 2026-12-26)
- Supabase's default grants give `authenticated` ALL incl. **TRUNCATE**, and **RLS does not apply to
  TRUNCATE** — that was the biggest hole (69 tables). `20261226090000` revokes TRUNCATE/REFERENCES/TRIGGER
  from `authenticated`/`anon` and fixes the default privileges. Re-check with
  `has_table_privilege('authenticated', oid, 'TRUNCATE')` → must be 0.
- **Do not block UPDATE/DELETE on `journal_lines` of a posted journal.** The approved `edit_posted_*` RPCs
  (permission `sales.post`/`purchases.post`, they write `audit_log`) edit those lines in place; a hard guard
  fails 37 tests. The shipped design: `journals_guard_posted` rejects header UPDATE/DELETE (`42501`) and
  `journal_lines_audit_posted` writes an `audit_log` row for every line change on a posted journal.
  Escape hatch for audited admin deletion: `set_config('erp.allow_posted_edit','on',true)`.
- **Every new function in `private`/`public` inherits PUBLIC EXECUTE ⇒ becomes anon-callable.** Always
  `revoke all on function … from public, anon, authenticated` right after creating it;
  `tests/db/final-parity-contracts.test.mjs` counts anon-executable definer functions and fails otherwise.
- `APP_ORIGIN` is now set on both projects by `.github/workflows/supabase-function-secrets.yml`
  (inputs: `target`, `confirm=SET_FUNCTION_SECRETS`); localhost was removed from `DEFAULT_ORIGINS`.
  Verify CORS with `curl -X OPTIONS …/functions/v1/username-login -H "Origin: http://localhost:5173"`.
- Applying migrations: `test-migrate.yml` (one file per run) or `production-migrate.yml`, which **requires a
  successful `backup.yml` run id** first. Both record `supabase_migrations.schema_migrations` — never insert
  ledger rows by hand. Production needs `-f migrations="a.sql,b.sql"`.
- `docs/SECURITY_REVIEW_2026-12-26.md` holds the P1 closures + P2 (8) / P3 (6) backlog with acceptance
  criteria; wave 2 starts with revoking EXECUTE on `private` from `authenticated`.
- **CSP is hash-pinned:** `public/_headers` carries `script-src 'self' 'sha256-…'` for the single inline
  bootstrap in `index.html`; `check:csp-hash` recomputes it, so editing that script fails the build. Keep
  `style-src 'unsafe-inline'` (React writes style attributes) and never re-add script `unsafe-inline`.
- **CSV exports must use `src/lib/csv.mjs`** (`csvCell`/`toCsv`): `check:export-safety` fails if any
  `new Blob(..., text/csv)` producer hand-rolls escaping. The helper stays `.mjs` + `.d.mts` because CI runs
  Node 20, which cannot import `.ts` directly (that is what broke preview-deploy once).
- **`private` schema grants cannot be revoked wholesale:** 181 of 220 are called by public SECURITY INVOKER
  wrappers or RLS policies; `tests/db/private-schema-surface.test.mjs` freezes the 30 functions without an
  inline auth check instead. Rate limiting is deferred — `*.workers.dev` has no zone for Cloudflare rules.
- Wave 2 shipped 2026-12-26 (7/8 P2 closed); details in `.openhands/memory/2026-12-26.md`.
- **Workflows pin actions by SHA** (48 refs) + `check:workflow-pinning`; no Dependabot (it needs PRs, which
  this repo forbids) — `actions-audit.yml` runs weekly, read-only, and fails when upstream moved.
- `error_logs` keeps `user_id is null` in its insert policy on purpose (errors before the scope resolves must
  still be logged); `error_logs_attribute_actor` fills it from `auth.uid()`. Length constraints: msg 4000,
  stack/context 20000 — the client already truncates to 2000/8000.
- Client roles hold **no CREATE** on `public`/`private`, so `search_path` shadowing is not exploitable and the
  91 definer functions with `public, private, pg_temp` are fine (pg_temp last is the safe pattern).
- `document_number_sequences` and `login_rate_limits` have RLS enabled and **zero policies** by design.
- Wave 3 shipped 2026-12-26 (5/6): P3-4 read-auditing deferred by the owner; P3-5 shipped as
  `anonymize_party`/`anonymize_employee` (migration `20261226100000`) — clears name/tax/phone/email/address
  (notes for employees), keeps id, code, credit limit, salary, invoices and journals; audit stores field
  names + reason, never values; second call returns `already_anonymized`. Policy:
  `docs/PII_ANONYMIZATION_POLICY_2026-12-26.md`. UI button still missing (needs separate approval).
- **Wrapper/impl grants:** a `security invoker` public wrapper calls `private.*_impl` with the caller's
  rights, so revoking EXECUTE on the impl from `authenticated` breaks it. Revoke from `public, anon` and
  grant to `authenticated` when the impl checks `auth.uid()` + permission inline.
- No Dependabot: version updates need PRs (forbidden). `dependency-audit.yml` (weekly, read-only) runs
  `scripts/dependency-report.mjs` — `npm audit` in CI only fires on push, so quiet weeks were unchecked.
  Dependabot *alerts* are a server-side repo toggle: the session token is a GitHub App installation token and
  `GET/PUT /vulnerability-alerts` returns 403 "Resource not accessible by integration" (app lacks the
  Administration permission) even though the account is repo admin — so it cannot be read or flipped here;
  the owner must use Settings → Code security, and `github.com/settings/security-log` (event
  `repo.vulnerability_alerts.disable`) shows who turned it off.
- Production deploys push a `prod-YYYYMMDD-HHMM` tag (only `production-deploy.yml` holds `contents: write`);
  `prod-2026-12-26` = commit `123440a`. Known-good points come from tags, not memory.
- Dependency gap 2026-12-26 (no CVEs): Vite 6→8, TypeScript 5.7→7, React 19.0→19.3, supabase-js 2.89→2.121.
- PII UI (2026-12-26, owner-corrected): **no per-row erase button** — the owner rejected it as a
  misclick risk. Single entry point is the Settings tab `privacy` (`PrivacyDataSection.tsx`, rendered
  only when `canManageSettings`): entity switch → search → pick → reason ≥10 chars → danger button →
  final confirm modal → RPC. Rows keep only the "data erased" chip. `anonymized_at` is part of the
  frozen `PARTY_COLS` contract — update `referencePreload.ts` **and**
  `scripts/check-reference-preload.mjs` together. `check-manager-code-display` rejects raw
  `${row.party_code}` in template literals (use `[a,b].join(" ")` for search keys).
  New CSS `.catalog-button.danger`/`.anonymize-warning` lives in `ux-polish.css` with dark variants.
- Deps are **exact-pinned** in package.json, so `npm update` barely moves anything; real upgrades mean
  editing the manifest. Toolchain-only bumps (typescript/@types/pglite) cannot affect the shipped bundle.
  TS 5.9's stricter index access caught 2 spots in `TreasuryPage` account-statement sort (`?? ""`, `?? 0`).
- Preview worker = `https://ms-factory-erp-dev.msfsys.workers.dev` (Test env, needs login to inspect).
- **Permissions are two layers (2026-12-26):** `user_module_access` (14 modules × none/read/write)
  decides whether a screen exists; `user_action_access` (46 permission codes × none/read/write, branch
  row wins over global) decides what happens inside it. `private.permission_level_for(user, code, branch)`
  is the single owner of the resolved level; `private.has_permission` is only a wrapper over it, so
  never re-implement the order elsewhere. Module `none` beats any action override. `*.view` = read;
  every other code is a write action, and an action override of `read` on a non-view code resolves to
  `none` (read is not a grant). Saves go through `save_user_action_permissions`, which refuses
  self-edits (42501) and writes `audit_log` `user.permissions.updated`. Admin UI = Users → «الصلاحيات»
  (`UserPermissionsDialog.tsx`); the module grid stays in the create/edit modal.
- **Client-side action gating (stage 2):** `src/lib/actionPermissions.ts` exposes
  `useActionPermissions()` → `{can(code), canRead(code), level(code)}`, backed by
  `get_my_permission_levels` cached as `action-permissions:<user>:<org>:<branch>` (120s TTL). While
  loading/failing it returns **write**, so a network hiccup never blanks a screen — the server remains
  the only gate. Wired: TradingPage (create/approve), TreasuryPage vouchers (treasury.manage + banner),
  WarehousesPage (warehouses.manage). Also wired: HR payroll (hr.manage + hr.payroll.post), inventory move/adjust, accounting journal create/post, treasury new voucher.
- **Phone safety rules (owner asked after a mis-tap):** disabled buttons must be `pointer-events: none`
  (never rely on opacity alone), action buttons are >=44px with 10px gaps at <=760px,
  `touch-action: manipulation` on buttons, and irreversible postings (payroll, voucher, journal) ask via
  `confirmOnTouch()` — a helper that only prompts on narrow screens. `scripts/check-action-permissions.mjs`
  (in `check:all`) enforces all of this plus "never hide a write button, disable it".
- Contract scripts assert on exact source strings: changing a guarded JSX expression (e.g. the payroll
  post button) breaks `check:payroll-accounting`. Update the assertion to the new shape, keep the intent.
- **Reports split (2026-12-26):** `reports.export` is now its own permission (migration
  `20261226140000`), granted to every role holding `reports.view` so nothing changed for users;
  the export/print buttons fade without it. Production screens gate on `production.manage`
  (internal) and `subcontracting.manage` (external), including the stage row actions.
- **Vulnerability check without Dependabot access (verified 2026-12-27):** the app token cannot read
  `/vulnerability-alerts` or `/dependabot/alerts` (403) but **`/dependency-graph/sbom` returns 200**
  and `/security-advisories` too. So the working recipe is: download the SBOM, post its
  `{ecosystem:"npm", name, version}` list to `POST https://api.osv.dev/v1/querybatch`, and read back
  `results[].vulns`. Measured on 2026-12-27: 135 resolved packages, 0 hits, and `npm audit` agreed
  (0 vulnerabilities) — use this whenever the owner asks whether we are actually exposed.

## Toolchain + load performance (measured 2026-12-27)
- **Upgraded and verified:** react/react-dom 19.3.1, supabase-js 2.121.0, vite 8.4.6 (rolldown),
  @vitejs/plugin-react 6.4.0, typescript 7.1.2. All exact pins, `npm audit`/OSV clean before and after.
  Entry chunk 544 kB raw / 155 kB gzip → 386 kB / 113 kB; build 4 s → 0.4 s.
  TS 7 is the native compiler and still honours strict + noUnusedLocals: a probe file with an unused
  local and a wrong type both fail, so "tsc -b clean" is trustworthy.
- **Vite 8 CLI dropped `--allowedHosts`** (it is config-only now); `vite preview --allowedHosts ...`
  dies with CACError. Use `preview.allowedHosts` in the config, or test on localhost.
- **Workers Static Assets default is `cache-control: public, max-age=0, must-revalidate`** for every
  file, including hashed ones, so each navigation revalidated all 76 chunks. `public/_headers` is
  honoured (rules merge with `/*`); `/assets/*` is now `max-age=31536000, immutable`, `/sw.js` is
  `no-cache`, and `/*` deliberately carries no Cache-Control so index.html stays revalidated.
  Guard: `scripts/check-asset-caching.mjs` (in `check:all`).
- **Load slowness is the data layer, not the download.** Production TTFB is ~70 ms and the critical
  path is 2 requests (JS + CSS). `pg_stat_statements` (available on Production) shows the real cost:
  `invoice_register` page reads 2.4–5.5 s (mean 5.5 s over 172 calls) because the view calls
  `private.has_any_permission()` per document row over a `NOT MATERIALIZED` CTE chain and the count
  query repeats it; `dashboard_party_balance_totals` 1.37 s × 1,316 calls;
  `invoice_settlement_for_branch` 2.1 s × 599; `treasury_invoice_picker_display` ~0.9 s. Indexes on
  documents/journal_lines are already good, so the fix is view/RPC design, not an index.
- **Settlement/register rewrite (2026-12-27, migration `20261227100000`):** both views used to call
  `private.has_any_permission()` per document and `invoice_paid_amount`/`invoice_returned_amount`/
  `invoice_refunded_amount`/`purchase_invoice_additional_cost_for_document` per row plus
  `invoice_manual_settlement_pool` per party. They now resolve permission once per branch and read two
  set-based SECURITY DEFINER helpers (`private.invoice_settlement_amounts()`,
  `private.invoice_manual_settlement_pools()`) — definer rights are what keep a narrow role's settled
  amounts identical; inlining the same aggregates as the invoker silently zeroed them (caught by
  `tests/db/settlement-rpc.test.mjs`). Production: count 1165→271 ms, page 870→245 ms, settlement
  762→428 ms. Equality proven with `EXCEPT ALL` both ways on Production and Test; the only column that
  ever differs is `invoice_register.search_text` (its `string_agg` has no ORDER BY).
- **Vendor chunk split (vite `manualChunks`):** react 67 kB gzip, supabase 57 kB, vendor 8 kB, app entry
  46 kB. First load 178 kB gzip (+3%) but a deploy now only invalidates the 46 kB app chunk.
  Real production entry before the split was 625 kB raw / 173 kB gzip — the "386 kB/113 kB" figure in
  the earlier note came from a build without `VITE_SUPABASE_*`, where Vite drops the Supabase path.

## Dashboard/RPC performance pass (2026-12-27)
- Measured rule that worked: take `EXPLAIN (ANALYZE, FORMAT JSON)` **as the real user's JWT claims**
  inside `begin/rollback` with `set local role authenticated`; the reported `Execution Time` is the
  server cost, the difference to wall clock (≈107 ms here) is the local RTT. Never quote wall-clock as
  server time.
- Per-row `SECURITY DEFINER` helpers are the recurring cost: `party_balances` called
  `private.document_net_amount()` per document (358 ms), `dashboard_invoice_outstanding` called
  paid/returned/refunded per row, and `private.invoice_manual_settlement_pools()` joined every journal
  of a branch to every (party, account) key with six `NOT EXISTS` probes per pair (quadratic in
  parties × documents). Set-based replacements: `private.document_net_amounts(org,date)` +
  one aggregated `journal_lines` scan → 136 / 105 / 128 ms, `dashboard_receivables_display` 544 → 186 ms.
- Guards that must be updated whenever a settlement/private helper changes: `tests/db/final-parity-contracts.test.mjs`
  asserts the source text of `dashboard_invoice_outstanding`, and `tests/db/private-schema-surface.test.mjs`
  keeps a frozen list of private helpers without inline permission checks (any new pure helper must be added).
- Opening a document in the dashboard was 11 sequential PostgREST hops (party → products → units →
  settlement → vouchers → returns → order → warehouses). Restructured into 3 waves in
  `DashboardPage.openDocument`; keep new lookups inside a wave instead of appending awaits.
- **Test ≠ Production drift confirmed again:** Test's `dashboard_invoice_outstanding` was an older
  revision and `private.document_net_amount` did not exist there at all, so a Test before/after diff
  showed 7400 vs 7200 on one invoice. Production is the behavioural reference; prove parity on
  Production with `EXCEPT ALL` both ways before promoting.

## Row-by-row sweep: where the remaining latency lives (2026-12-27)
- `pg_stat_statements` on Production is the only honest source for "which RPC is slow in real use":
  the PostgREST wrapper hides the function name, so regex the statement text for `"public"."<name>"`.
  A 2-minute delta (calls/total_exec_time before vs after) shows current usage; warm EXPLAIN as the
  user's claims shows current cost. Old means are blended with pre-fix versions.
- Three recurring shapes:
  1. correlated per-row aggregates (six in `report_invoice_remaining`) → one aggregated CTE + join;
  2. CTE with a scalar function in a cross join that the planner pulls up
     (`treasury_statement_display`): mark it `as materialized` or the helper runs once per row;
  3. **RLS as the residual cost**: branch policies call `private.has_any_permission()` once per
     scanned row (~0.15 ms × hundreds of rows = 0.1–0.2 s). Converting a read-only, self-gating,
     branch-filtered function to SECURITY DEFINER removes it (101 → 5 ms on the same data).
- **Never** make a function SECURITY DEFINER if it reads a *view* that relies on RLS: the view has
  no branch column of its own, so the definer sees every organization. `dashboard_inventory_summary`
  reads `inventory_valuation` and returned 250 instead of 50. Keep such functions invoker.
- Repo drift found: the repo's `dashboard_inventory_summary` never added WIP (1310) to the card while
  Production does (total 522,718.21 includes 17,606.28 WIP). Repo now matches Production and the seed
  test asserts 250 = 200 WIP + 50 stocked.
- `production-migrate.yml` reads the migration file from the **remote** `main`: always `git push`
  before `gh workflow run`, otherwise the validation step fails in 2 s with "Missing migration".
- context7 is not installed in this environment (no MCP server, no skill). For "latest code" use
  `source-driven-development` + fetch the official docs page with curl (postgresql.org page per
  construct: sql-createfunction, ddl-rowsecurity, sql-createview, queries-with) and quote it.

## Posted-invoice edits and party balances (learned 2026-12-27)
- `party_balances()` counts invoice amounts from `private.document_net_amounts` **plus** every posted
  1200/2100 line that carries a `party_id` and is not the current journal of a document. So an edit flow
  that leaves the original journal party-tagged but writes its reversal/replacement without `party_id`
  makes the invoice count twice — a fully paid invoice shows a balance equal to the invoice.
- Both edit paths had this gap: `private.edit_posted_sales_invoice_impl` (reversal insert missing the
  `party_id` column, replacement JSON missing the key) and `private.edit_posted_purchase_invoice_impl`
  (2100). Fixed in `20261227203000_posted_edit_preserve_party_attribution.sql`; that migration also
  repairs rows already written. Note `pg_get_functiondef()` returns no trailing `;` — append it when
  copying a live body into a migration.
- A second `-ADJ-` journal for the same invoice is **not** automatically a duplicate: each edit reverses
  the journal it replaces, so check `journals.reversal_of` before claiming a double posting.
- Verify such fixes with a `tests/db` case that asserts `party_balances` follows the revised invoice;
  production check = GL 1200 total unchanged + the affected party balances.

## Mobile/CSS verification without a login (learned 2026-12-28)
- Chromium lives at `/usr/bin/chromium`. `--window-size=390` is clamped to a 500px
  viewport, so measure through CDP instead: launch with `--remote-debugging-port=9222`,
  drive it from Node (built-in `WebSocket`), call `Emulation.setDeviceMetricsOverride`
  and `Runtime.evaluate`. A copied-CSS harness in `/tmp` plus the real markup from a
  component is enough to measure overflow/tap targets/font sizes.
- Harness pages MUST carry `<meta name="viewport" content="width=device-width,initial-scale=1">`;
  without it mobile emulation keeps a 980px layout viewport and `(max-width:760px)` never matches.
- Card text overlap root cause: a nested `white-space:nowrap` span inside a card cell
  overflows horizontally and paints over the neighbouring field (measured 289px spill at
  390px). Guard lives in both card layers (`max-width:760px` and `761–1024px`): every
  descendant of a non-`.document-number` cell wraps with `overflow-wrap:anywhere`.
- `.hint-select.is-empty::after` renders the empty hint with `nowrap` + ellipsis; long hints
  (e.g. «اختر أمر إنتاج أو أمر تصنيع») are clipped in narrow fields — phones now clamp to 2 lines.
- The global "contains" row filter only rendered when a page had `.erp-period-bar`; it now has
  three modes (hidden / portaled into the chip row / own full-width row) so it is never inside
  a horizontally scrolling strip.
- Party statement load: 7 sequential round trips → 3 (independent reads together, journal
  fallback only for posted documents without lines; Production has 0 such documents) plus a
  `party-statement:<user>:<org>:<branch>:<party>` cache (TTL 30s) invalidated by realtime.

## Voucher settlement + invoice outstanding (learned 2026-12-28)
- **Invoice open amount has one owner: `public.dashboard_invoice_outstanding(branch_id, as_of_date)`**
  (columns: invoice_id, document_type, party_id, document_date, due_date, exchange_rate,
  invoice_total, remaining, paid_amount, returned_amount, refunded_amount, document_number,
  currency_code; **no branch_id in the output**). It nets voucher allocations **plus** posted
  returns, refunds and manual-journal FIFO settlements. Recomputing "lines − discount −
  allocations" overstates it: `private.validate_cash_document_allocations_impl` then rejects
  approval with «Invoice outstanding balance changed after returns or settlements».
- `private.document_net_amount` does **not** exist on Test; the real helpers are
  `private.document_net_amounts(org, date)`, `private.invoice_settlement_amounts()`,
  `private.invoice_manual_settlement_pools()`, `private.invoice_paid_amount(uuid)`.
- Voucher FIFO settlement: `public.allocate_cash_document_fifo(uuid)` deletes and rebuilds the
  voucher's allocations oldest-first (document_date, document_number, id) and returns
  `{allocated, invoices, leftover}`; refuses account-matched, posted, and party-less vouchers.
- Posting a voucher does **not** require allocations equal to the amount — `post_cash_document_impl`
  only posts the control account (1200 receipt / 2100 payment), so a receipt without invoices is a
  legitimate advance. `voucherHasValidMatch` in the UI agrees.
- `npm run build` fails without `MSF_ALLOW_QA_TEST_DATABASE=1` because `prebuild` runs `check:all`
  and `check:env-isolation` treats `.env.local` pointing at Test as an error.
- DB test seeding facts: `document_lines` has **no** `line_no`/`description`/`warehouse_id` and
  `product_id` is NOT NULL → seed `units_of_measure` + `product_types` (org+code FK) + `products`
  first. `cash_documents` CHECK forces `payment_method='cash' ⇒ cash_box_id set, bank NULL`.
  Call `create_cash_document_draft` **as the authenticated user** (auth.uid() required), not as
  superuser. `min(uuid)` does not exist.

## Invoice party attribution is the root of "invoice became settled" (learned 2026-12-28)
- The AR (1200) / AP (2100) line of an invoice journal **must carry `party_id` at posting**.
  `private.invoice_manual_settlement_pools()` treats every posted, party-tagged 1200/2100 line
  that is not a document's current journal (and is not a voucher/return journal) as a **manual
  settlement**, and `party_balances()` adds the same lines as movements. A party-less original
  journal plus a party-tagged edit reversal therefore credits the customer the invoice amount:
  the invoice is FIFO-settled as paid and the party balance drops to 0.
- Owner report 2026-12-28 (SA-0002 / «حسام مكتب Hero», 18,360): fixed at the source by
  `20261228180000_invoice_party_attribution_fix` (data repair of null party on 1200/2100 invoice
  journals + attribution in `post_sales_invoice_impl`/`post_purchase_invoice_impl` + defensive
  set inside the posted-edit impls) and `20261228190000_fix_sales_posting_party_values` (the first
  migration added a column to one row of a multi-row VALUES list and broke posting).
  Both applied to Test and Production 2026-12-28.
- Rejected alternative (do not resurrect): excluding edit reversals from the two readers via
  `audit_log.before_data.journal_id`. One owner per value — attribute at posting.
- `public.dashboard_party_balance_totals` now splits by `parties.party_kind` (customers → 1200 side,
  suppliers/subcontractors → 2100 side), not by balance sign; it is SECURITY DEFINER because the
  parties RLS hides rows from dashboard.view-only roles. `20261228160000`.
- After that repair Production ties exactly: GL 1200 155,219.00 = customer balances;
  GL 2100 −59,703.72 = suppliers −167.52 + subcontractors −59,536.20. The dashboard «مستحق
  الموردين» shows **gross** 65,378.70, i.e. it does not net 5,674.98 of supplier *debit*
  (advance) balances (فلاير اكسبريس 5,000 + مصنع Hook 674.98) — owner decision pending.
- Open refinement, not a duplicate fix: invoice journals written *before* this migration for
  documents whose number does not follow `SI-JV-<number>` stay party-less.

## Accounting integrity guards (2026-12-28)
- `supabase/migrations/20261228200000_accounting_integrity_guards.sql` installs **deferred constraint
  triggers** (`journals_assert_integrity`, `journal_lines_assert_integrity`, `sales_invoices_assert_link`,
  `purchase_invoices_assert_link`, `cash_document_allocations_assert_integrity`). They only inspect rows
  written in the same transaction, so existing legacy rows are never re-validated and nothing blocks a
  deploy. They reject: unbalanced posted journal (>0.01), a 1200/2100 line with `party_id is null`, an
  invoice whose journal control line lacks the invoice party or the document net, an allocation whose
  invoice belongs to another party.
- Consequence: any writer must now set `party_id` on control lines — including manual journals
  (`AccountingPage` gained a per-line party picker) and reversals of old party-less journals. Four
  Manager-era posted 2100 lines still have no party and cannot be reversed from the UI until attributed:
  `MF-584E12F185F741`, `MGR-ADJ-DUP-RV-77`, `MGR-ADJ-EMB-COST-REV`, `MGR-RV-77`.
- Notes-only edits of a posted **sales** invoice now go through `public.edit_posted_sales_invoice_details`
  (in place, no journal) — the reversal path `edit_posted_sales_invoice` must not be used for note/date
  only changes, because a reversal credit on 1200 used to be counted as a payment.
- `parties.phones text[]` (primary stays `phone`); the trimmed party column list is duplicated in
  `src/lib/referencePreload.ts` and `scripts/check-reference-preload.mjs` and both must stay identical.
- `cash_voucher_register_page` now tie-breaks same-day vouchers by `document_number desc` (was uuid) and
  searches amount + date; production DB is ~40 MB total (audit_log 1.9 MB is the largest table).

## Owner's "why was this reversed?" questions (2026-12-29)
- Two Manager-era reversal pairs look like unexplained reversals in the UI but net to zero:
  embroidery subcontract cost `MF-584E12F185F741` (Dr 1310/Cr 2100, 5,664, شكري اسعد, MGR-PO-28)
  vs `MGR-ADJ-EMB-COST-REV` (Manager reversed an unapproved automatic embroidery cost), and
  duplicate receipt `MGR-RV-77` (605) vs `MGR-ADJ-DUP-RV-77`. The four 2100 lines were party-less;
  `20261229090000_attribute_legacy_party_less_control_lines` attributes them (balances unchanged).
- `JV-PRET-MGR-20261224` was created 2026-12-24 to move imported return cost 6400→2100 and reversed the
  next day (`REV-JV-PRET-MGR-20261224`, "المرتجع مسجل في مستندات Manager") because `MGR-PR-3` already
  carries its own journal `MGR-MJ-DN2-3`. Do not "fix" that pair again.
- Visual-review path on Test that works without the edge function (CORS blocks localhost):
  create a temp `auth.users`+`auth.identities`+`profiles`+`user_roles` row with a bcrypt password,
  sign in from a `public/dev-*.html` helper page using supabase-js `signInWithPassword` (session lands in
  the same localStorage key), and add `server.allowedHosts: [".all-hands.dev"]` to `vite.config.ts`.
  Delete the helper page and the temp user afterwards.

## Manager .manager backup decoding (learned 2026-12-30)
- Format: SQLite (`Objects`: Key=GUID text, ContentType=GUID text, Content=binary). Content is protobuf
  wire format without a .proto; refs to other objects are encoded as a 2-field message of two fixed64
  halves. The working GUID byte order is one of: raw, reversed 8-byte halves swapped, or
  `u[:4][::-1]+u[4:6][::-1]+u[6:8][::-1]+u[8:]` (.NET Guid layout) — keep all candidates in the keymap
  and match by lookup, do not guess a single transform.
- Decoded facts: transaction objects reference **both** the party and the cash/bank account, so the
  per-voucher account IS recoverable. Account distribution of 403 vouchers: `01016661837 (محمود)` 217,
  `نقدي` 117, `100066151829` 52, `01011550189 (سامح)` 11, `(01022829288) محمود` 6.
- Amount lives at `11.18.1` of a line message; label/description at field 19. The date field is still
  unidentified (no serial ints 40k–60k, no .NET ticks in the fixed64 pairs) — needed before matching
  vouchers to our 767 cash_documents rows.
- The RAR parts sit in the repo root; `*.rar` is now gitignored (owner approved), deletion deferred
  until reconciliation is verified.

## Sandbox handover (2026-12-30)
- A fresh sandbox contains **only git-tracked files**. The ignored `*.rar` Manager backup is absent
  (searched `/`; repo 25 MB; largest Git blob 823 KB), so checkpoint items 1–3 are blocked until the
  owner re-uploads the parts. Never invent the voucher date or account mapping.
- Verified live Test state matches the checkpoint: 500 movements, qty 4,374.03, value 505,036.33,
  net 0.00, zero unbalanced journals, links 381/255/365/66, 670 cash docs (all `cash`, all on 1100),
  767 lines on 1100, 0 on 112% accounts.
- **Item 4 done:** Production (the 2026-12-11 Manager import) still holds the real per-order material
  detail: 66 rows / 27 jobs / 15,397.41. `supabase/repairs/manager_job_materials_20261230.py` maps
  MGR-PO-N -> SPO-N-MMDD, matches the 66 Test `production_issue` movements by product+qty+date,
  inserts `subcontract_job_materials` (planned=sent, consumed=0, unit_cost from the Test movement)
  and re-links the movements. Result: 66 rows, value 897,463.09, stock/journal totals unchanged.
  Only `SPO-22-0823` (34 pcs) has no materials because Production has no matching job.
- The old Test job links were wrong for shared dates: all 10 Jan movements sat on SPO-8, and the
  10/12/13 May movements were split across SPO-11/14/15 instead of their real jobs.
- **Items 2–3 done for 598/670 docs:** Production's cash lines are ledger-derived (every doc's
  journal has one matching 112xxx/1110 line), so the mapping is authoritative per voucher even
  though the aggregate differs from the 403 decode. `manager_cash_wallet_split_20261230.py`
  backfilled `journal_lines.account_id` on all 2,959 lines (they were NULL, so every statement was
  empty), moved 598 1100 lines to 112004/112003/112005/112001/111002, and set the cash_documents
  fields. Balances: Mahmoud 528,490 / Samah 39,500 / Mahmoud-2 18,720 / CIB −120,092 / cash −9,733 /
  1100 −199,330. 72 docs stay on 1100 (67 no Production match + 5 shared/unequal journals) pending
  the archive.
- `cash_documents.document_number` is not a reliable join key (many duplicates like "13", "90");
  join through `journal_id` instead — all 670 docs have one, and 690 rows match the 1100-line
  journals because some vouchers carry multiple cash lines.

## Handover close (2026-12-30, Test)
- `party_balances()` now sums posted 1200/2100 journal lines only (migration
  `20261230230000_party_balances_from_control_accounts.sql`), so it ties to GL exactly:
  customers 79,759.00, suppliers −16,412.52, subcontractors −59,417.00, total 3,929.48.
  The old document-based semantics were retired; `tests/db/accounting-4.test.mjs` was updated.
- Inventory suspense account **1390** holds **1,039.96**; 1300=161,630.33, 1310=0,
  1320=302,793.99, 1330=40,612.01. Inventory accounts total 505,036.33 = stock value.
- 43 invoice-payment allocations (127,330.00) added; 741 allocations total 4,937,883.00;
  0 over-allocated vouchers/invoices, 0 party mismatches.
- Manager `.rar` archive is **not present** in this workspace (`/workspace`, `/tmp` searched);
  the date field cannot be re-extracted here. Dates were confirmed earlier from
  `receipts_payments.xlsx` (622/623; only the 33,500 capital voucher differs).
- Test cash: 670 vouchers all have wallet/bank/cashbox; 767 cash lines split across
  111002/112001/112003/112004/112005; 0 lines on 1100; 0 null `account_id`.
- `npm run test:db` = 217/217; `check:migrations` = 534 files.

## Manager GL export parsing + account balances (2026-12-30)
- `manager_exports/قيود دفتر الاستاذ العام.xlsx` has an **`الإجمالي — <account>` total row inside each account section**, plus an `الأرباح (الخسائر) خلال الفترة` summary row after the last account. Summing them as transactions doubles the account (sales showed 5.92M instead of 2.96M) and inflates `هالك مخزن` by 579,420.77. Exclude rows whose description starts `الإجمالي` / `الأرباح`.
- After excluding them, Test matched Manager account by account on 2026-12-30: revenue 2,960,986.74 · COGS 2,353,956.97 · write-off 1,237.43 · sales discounts 18,912.74 · purchase discounts −1,697.21 · inventory 505,036.29 · suspense 1,040.00 · cash 257,555.00 · customers 79,759.00 · suppliers −75,829.52 · net profit 579,420.77.
- Import had parked **sales + purchase discounts in 4900** and **COGS + write-off in 5100**; 4110/4910/6540 were zero. Repair `reclassify_discounts_and_writeoff_20261230.py` moves 41 lines (25 sales-discount debits to 4110, 14 purchase-discount lines incl. 120 debit to 4910, 2 write-off lines to 6540) and 0.04 rounding between 1300/1390. No amount changed; every journal balanced.
- `3200` stays 0 because current profit is not closed; total equity (3100 + P&L) matches Manager when the P&L result is included.

## Cash balance fix (2026-12-30, final)
- Do **not** solve cash distribution with a plug journal; owner rejected it. Remove any `ADJ-CASH-BALANCES-*` and fix the voucher cash lines.
- `MGR-JV-00345` (loan repayment 14,360) had all 15,910 on CIB. Correct split: CIB 910 + cash 6,590 + Mahmoud wallet 8,410, less 1,550 wallet payment = 14,360. Voucher is `payment_method='mixed'` with tenders bank 910 / cash 6,590 / wallet 6,860.
- Final cash balances: 111002=0, 112001=23,742, 112003=39,500, 112004=171,268, 112005=23,045; total 257,555. Trial balance 16,844,387.74 balanced.
- Posted-journal guard can be bypassed for an explicitly requested repair with `set local erp.allow_posted_edit='on'`; use only for the named correction.

## No adjustment journals (2026-12-30, final)
- Owner requires zero `ADJ%` journals. Inventory classification now lives inside source purchase invoices:
  - `MGR-PI-01038` 1320 192,600.19 + 1390 1,040 + 1300 39,872.31
  - `MGR-PI-00082` 1320 110,193.80 + 1300 34,286.20
  - `MGR-PI-00333` 1330 40,612.01 + 1300 11,747.99
- Deleted `ADJ-INV-RECLASS-20261230` and `ADJ-INV-SUSPENSE-20261230`; `ADJ%` count is 0.
- Final inventory: 1300=161,630.29, 1320=302,793.99, 1330=40,612.01, 1390=1,040.00; total 505,036.29. Cash total 257,555.00. Trial balance 16,499,941.74 balanced; profit 579,420.77 unchanged.

## Dashboard party net fix (2026-12-30)
- `dashboard_party_balance_totals` used sign filters: payables summed only negative supplier/subcontractor balances, ignoring supplier debit advances. Supplier `فلاير اكسبريس` has +5,000 debit, so payables showed 80,829.52 instead of net 2100 = 75,829.52; working card showed −1,070.52 instead of 3,929.48.
- Fixed by netting supplier/subcontractor balances regardless of sign (both parties still split by sign). Migration `20261230233000_net_supplier_advances_in_dashboard_payables.sql` applied on Test.
- Verified as authenticated: receivables 79,759.00, payables 75,829.52, net 3,929.48.

## Settlement discount after posting (2026-12-30)
- Migration `20261230240000_cash_voucher_settlement_discount.sql` adds `cash_documents.discount_amount` and
  `public.record_cash_document_discount` / `private.record_cash_document_discount_impl`.
- Purchase invoice or party-only payment: **Dr 2100 / Cr 4910**. Sales receipt/invoice: **Dr 4110 / Cr 1200**.
  Cash amount is unchanged; an optional invoice allocation is increased by the discount.
- Payment linked to a production/subcontract order reduces the order cost instead: **Dr 2100 / Cr 1310 WIP,
  1320 on-hand, 7350 sold or 7300 rejected**, and reduces the linked `production_cost_entries` /
  `subcontract_job_costs` row (`amount >= 0`; reject a discount above it). `stock_movements.unit_cost` for the
  on-hand share is reduced too; triggers `stock_cost_layers_tg` rebuild layers.
- `CREATE OR REPLACE VIEW` cannot insert a column in the middle; `cash_voucher_register.discount_amount` was
  appended at the end. UI `voucherRegisterFields` selects it explicitly.
- Cost-order test needs `set_config('erp.voucher_cost_journal', <journal>, true)` before inserting the cost row,
  otherwise the cost trigger tries to post a second journal.
- `tests/db/party-kind-balance-totals.test.mjs` now expects payables `-90` (net supplier advance) per
  `20261230233000`; full `npm run test:db` = 217/217 after this alignment.

## Voucher-form discount (2026-12-30)
- `20261230241000_cash_voucher_draft_discount.sql` adds `set_cash_document_discount` (draft/approved only) and stores
  `cash_documents.discount_amount`; the voucher form now has a discount field and computed total due.
- The form amount remains **net cash**. On post, invoice/party vouchers call `record_cash_document_discount` to add the
  invoice allocation and post 4910/4110. Cost-order vouchers **skip** that call: their cost entry is already the net paid
  amount, so applying the discount again would double-reduce the order cost.
- Cost-order discount must not exceed the paid amount; expense vouchers without a party reject discounts.
- `20261230242000_apply_voucher_discount_on_post.sql` makes `public.post_cash_document` apply the stored discount after posting
  for invoice/party vouchers (so direct API posts are covered too). It is `security definer` with a pinned search_path,
  clears `discount_amount` before calling `record_cash_document_discount_impl` (which adds to it), and skips cost orders.
  A failed discount journal rolls the whole post back, because both run in the same transaction.

---

## Info-box strips are five/six per row, flex-fill (2026-12-30)
- `.document-detail-meta` (all document detail modals) and `.catalog-summary` (module summary cards) are
  `display:flex; flex-wrap:wrap` with `> * { flex:1 1 calc(20% - 5px) }` (five per line, last row still
  grows to fill) + `.full { flex-basis:100% }`. A `:has(... :nth-child(5n+1 of div:not(.full)):nth-last-child(1 of div:not(.full)))`
  rule widens the basis to `calc(100%/6 - 6px)` for 6/11/16-item groups so no box is left alone on the
  last line. Phone ≤650px = two per line, owned by `html body #root .document-detail-meta > div` in
  ux-polish (the #root id beats the `:has` rule). Any `grid-template-columns` on these is dead code;
  `scripts/check-treasury-wallets.mjs` asserts the flex contract in `styles.css`, so reintroducing the
  old 4-column grid fails `npm run build`.
- A `.full` box must stay LAST in its meta group (a `.full` in the middle breaks the row math and can
  orphan the boxes after it); `PartiesPage` statement was reordered so address is the trailing `.full`.
- Verifying app CSS in a static page requires wrapping the markup in `<div id="root">`, otherwise the
  `html body #root …` rules in `ux-polish.css` do not apply and the preview lies.

## Party statement (2026-12-30, commit 5891eef)
- The statement table owns its column widths inside `@media (min-width:761px)` in `ux-polish.css`;
  8 cols 10/10/10/23/18/10/10/9 and 9 cols (with currency) 10/9/9/20/16/9/9/9/9, summing to exactly 100.
  Cell padding is counted via `box-sizing:border-box` + `padding-inline:6px`; the account cell wraps.
- Anything that sets `width` on `.document-detail-lines th:first-child` with the `html body #root`
  prefix (line-editor rules) beats the statement's plain selectors — the statement needs its own
  `html body #root .party-statement-modal ... th:first-child` override, otherwise the 22% rule
  reintroduces the overlap.
- Statement caches: `party-statement:<user>:<org>:<branch>:<partyId>` (5 min) plus
  `party-statement:refs:...` — the refs key must keep the `party-statement:` prefix because the
  realtime hook invalidates by that prefix and `party-statement-refs:` does not match it.
- Diagnose statement slowness by counting round-trips, not rows: Test data is tiny (max 47 documents
  per party). Waves: documents/vouchers/returns + references (parallel) -> lines/journals/allocations
  -> conditional journal fallback.

## Party statement loading (2026-12-30, commit 36f3a3d)
- The statement now costs two round trips: `documents` is fetched with
  `document_lines(...)`, `sales_invoices!sales_invoices_document_id_fkey(journal_id)`,
  `purchase_invoices!...` and `cash_document_allocations(...)` embedded (the invoice embeds MUST
  carry the FK hint or PostgREST answers PGRST201), and `journal_lines` carries
  `journal:journals!journal_lines_journal_id_fkey(...)`. Vouchers/returns also select `journal_id`
  so "journal already shown by a document" is known without the five-table lookup.
- `journals.is_manual_entry` and `journals.source_type` are USELESS on this data: all 1049 journals
  are `is_manual_entry=true` with `source_type=null`, while 950 of them are referenced by a document.
  Never replace the five-table link check with those flags.
- Parity proof without a login: replay the old and new fetch sets with `pg` on Test, feed both into one
  copy of the movement builder, and diff rows (nine parties matched exactly).
- PostgREST select syntax can be validated with the public `sb_publishable_*` key from the bundle:
  a 401 "permission denied" means the relationships resolved; PGRST200/201 means they did not.
- **PostgREST one-to-one embeds break array spreading.** `sales_invoices.document_id` and
  `purchase_invoices.document_id` are UNIQUE, so `select=...,sales_invoices!fk(...)` comes back as an
  **object or null**, not an array; `...(row.sales_invoices||[])` throws `not iterable` and the whole
  workspace shows the generic "حدث خطأ أثناء تنفيذ العملية". Normalise with one `asRows()` helper
  (`PartiesPage.tsx`) before merging embedded rows.
- **Failed chunk loads are not always cache-random: the Worker answers a missing asset with the SPA
  fallback (200 text/html).** The service worker used to cache any `ok` response under `/assets/*.js`,
  so an HTML body lived at a JS URL forever and `lazyPage` reported "Page module is empty or has no
  default export" (it logs to `public.error_logs` on Test — read it to see which chunk failed).
  `public/sw.js` now refuses HTML for asset URLs, refetches with `cache:"reload"`, and the shell cache
  is `ms-factory-shell-v3`. A browser that was already poisoned heals after two reloads.
- **Live statement check without the login edge function (CORS blocks localhost):** write `.env.local`
  with the Test URL + `sb_publishable_*` key, `npm run dev`, then inject
  `sb-kgnucuzqiauufyiageez-auth-token` (password-grant JSON from `/auth/v1/token`) plus
  `ms-factory-active-branch` into localStorage for `http://localhost:5173` with `browser_set_storage`.
  `check:env-isolation` then needs `MSF_ALLOW_QA_TEST_DATABASE=1` in the process env for `npm run build`;
  delete `.env.local` afterwards so local builds stay green.
- **`%`-based flex rows with 1px borders always overflow by a hair.** The document detail meta boxes used
  `flex:1 1 calc(20% - 5px)` plus borders and `gap`, so the fifth box dropped alone onto a half-empty
  row (an owner-reported layout bug). They are now `display:grid` with
  `repeat(auto-fit, minmax(136px,1fr))` and `>div:last-child{grid-column-end:-1}` so a lone last box
  stretches; `.full` cells keep `grid-column:1/-1`. Same fix pattern applies to any 5-per-row strip in
  `ux-polish.css` (see `.catalog-summary`, still flex with the same hazard).
- Detail modals are `.catalog-modal.wide.document-detail-modal`; `.catalog-modal.wide` wins on width over
  `.document-detail-modal{width:min(900px,100%)}` because it has two classes, so measure the real modal
  width before reasoning about column counts.

## Party balance vs statement: one owner (2026-12-30)
- The parties list and the trial balance read `party_balances` (posted `1200`/`2100` lines grouped by
  `party_id`). The statement used to be built from document headers of five sources — two owners, two
  numbers. Returns imported from Manager exist as BOTH a document and a manual `MGR-CN/DN-*` journal, so
  the header-based statement counted them twice (مكتب خوليو closed at −138,610.6 instead of 26,306).
- The statement lists one row per attributed posted journal, summing the party's `1200`/`2100`
  lines, ordered by `journal_date` then **source document number** (Manager's journal numbers do not
  follow voucher numbers: 34 has journal 00775, 33 has 00776). The screen shows newest date first but
  same-day rows keep doc order; the running balance is still accumulated oldest-first.
- Posted documents with no linked journal are shown as a notice, never in the balance: 19 today, of
  which 9 match a manual journal by party+amount+date (linkage gap) and 10 have no journal at all.
- When the parties screen shows every balance as 0 for a test account, check `getErpScope()`: it takes
  the `user_branch_access` row with the lowest `branch_id`, so an account granted the placeholder branch
  `2222…` resolves organization `1111…` and every RPC returns nothing. Real branch is `614f90b7…`.

## Imported returns (2026-12-30)
- The Manager import created sales/purchase returns **only** as `documents` rows; `sales_returns`,
  `purchase_returns` and their line tables are empty on Test (Production has 20 real return records
  and zero imported return documents). The returns screens read `return_register_page`, so they showed
  nothing, and the sales/purchases registers are invoices-only by design.
- Creating real return records is blocked by NOT NULL `sales_invoice_document_id`/`warehouse_id` and
  NOT NULL `sales_invoice_allocation_id` on the lines: the imported documents carry no invoice link and
  no allocation, so a real record would mean inventing the invoice chain.
- `20261230230000_return_register_includes_imported_returns.sql` replaces `return_register_page` only
  (read-only): it unions posted return documents with no return record of the same number, flags them
  `imported=true`, and attaches a journal only when exactly one posted journal matches the party control
  amount within 3 days and is not linked to any document. `ReturnsPage.tsx` renders such rows read-only
  («مستورد من Manager — للعرض فقط») and reads their lines from `document_lines`.
- Live on Test: sales returns 10 rows / 161,944.64, purchase returns 9 rows / 70,512.00.

## Vouchers, discounts, Test env (2026-12-30)
- Five imported receipts were cross-linked: 328↔00234, 329↔00219, 330↔00233, 333↔00226, and 314
  shared 00397 with 280. Fixed on Test by `20261230250000_fix_mislinked_manager_vouchers.sql`; live
  check: 0 posted cash documents whose date differs from their journal.
- `party_balances` must use only `1200`/`2100` lines. A 4910 purchase-discount line carries the party
  for reporting but must not move the payable; علاء صفار and مستلزمات both close at 0 despite 40 /
  350.21 discounts. A regression test now inserts a 4910 party line.
- `MGR-JV-00345` is a compound loan repayment split over 112004/111002/112001/1230/1231; it is the one
  posted cash document intentionally left without a single wallet.
- `.env.local` is ignored and can vanish between sessions. Without it `npm run build` embeds no
  Supabase URL and the deployed app shows «إعدادات الاتصال بقاعدة البيانات غير مكتملة». Recreate it
  with the Test URL/key and build with `MSF_ALLOW_QA_TEST_DATABASE=1`; verify the built bundle contains
  `kgnucuzqiauufyiageez.supabase.co`.
- Manager RAR: `bsdtar` silently produced a corrupt SQLite (`integrity_check` failed); `unar` extracted
  it correctly. Use `unar` for these archives.

## Production purge tooling (2026-12-30)
- `scripts/purge-production-business-data.mjs` + `supabase/cleanup/production_purge_business_data.sql`
  + `.github/workflows/production-purge-business.yml` (manual, `confirm=PURGE_PRODUCTION`, runs the B2
  backup first) remove all business rows from Production and keep org/branch/users/roles/COA/treasury/
  reference/periods. Dry run = delete inside one transaction then `ROLLBACK`; defaults to purging
  products/variants/BOMs/parties (`--keep-catalog` keeps them).
- `postgres` role here is **not** superuser but has `bypassrls`; `set local session_replication_role=replica`
  works and is what lets DELETE bypass the posted-journal immutability trigger. TRUNCATE needs CASCADE,
  which would also truncate the kept `financial_periods` (FK `closing_journal_id`) — use DELETE.
- Production holds **ERP-native documents that are not in Manager/Test**: SA-0001/0002/0003, PU-0001,
  CR-0001..0006, CP-0001..0002 (+15 journals, 42 lines). Exported to
  `backups-local/rescue-native-docs-20261230.json` (gitignored; the repo is public, never commit data).
- Environment master data diverges: Test `MSF` = 62 accounts + 8 warehouses (`001`,`002`,`WH-QA*`) +
  duplicate product types + no defect codes; Production = 58 accounts + 6 warehouses (`FG/PUR/RAW/SCR/SUB/WIP`)
  + 9 defect codes. Map or unify before loading Test data into Production.
- `maintenance_archive.test_reset_snapshot` holds 503 Test rows inside Production.

## Mobile card overlap root cause (2026-12-30)
- `src/styles.css` line 61 sets `table { white-space: nowrap }` globally. Any phone/tablet card
  block in `ux-polish.css` that adds only `overflow-wrap: anywhere` **cannot** wrap — `overflow-wrap`
  does not apply to a `nowrap` line, so long text paints over the neighbouring card field/column.
  The generic register card blocks already set `white-space: normal` (fixed 2026-12-28); the
  `.document-detail-lines` and `.document-detail-modal`/`.party-statement-modal` blocks did not
  (fixed 2026-12-30). When adding a card layout, always declare `white-space: normal` on cells and
  keep `.document-number`/date cells `nowrap`.
- Reproducing UI without logging in: serve the repo root with `python3 -m http.server`, put a
  throwaway HTML in the repo that links `/src/styles.css` + `/src/mobile-ux-overrides.css` +
  `/src/ux-polish.css` with the real classes/data-labels, and open it inside `<iframe width=390>`
  (media queries follow the iframe viewport). Add a script that dumps `getComputedStyle` for the
  suspicious cells. Delete the harness afterwards.
- Returns carried no بيان: it lives on the source invoice `documents.notes`, or for Manager imports
  on `journals.description` (`MGR-DN-*`). Migration `20261230280000` backfills both; the return
  document prints `document-detail-note`, the register gained a notes column, and the create form
  prefills from the invoice.

## QA test organization removed (2026-12-30)
- `organizations` code `QAAUDITT` + `branches` code `QA` were a Test fixture that reached Production
  with the clone. Migration `20261230290000_remove_qa_test_organization` deletes them on both envs
  after a guard that counts every public table with `organization_id`/`branch_id` and raises when a
  single business row remains. It removed 20 QA chart accounts, 1 cash box, 2 warehouses, 2 product
  types, 1 closed QA period and 2 branch-access rows; journals/stock/balances untouched.
- Deleting a whole organization needs this order: user_branch_access -> cash_boxes -> warehouses ->
  product_types -> financial_periods -> chart_of_accounts (self-FK, one statement) -> branches ->
  organizations. `branches`/`organizations` FKs are mostly NO ACTION, so leftovers block the delete.
- Both envs now hold exactly one org (MSF) and one branch (MAIN): 62 accounts, 1,049 journals,
  Dr = Cr = 16,499,941.74, stock qty 4,374.030.

## Bank fees on vouchers (2026-12-30, Test + Production live)
- `cash_documents.bank_fees` + `bank_fees_account_id`; fee posts as a separate 6130 expense and
  never changes the voucher amount (receipt: bank debited net; payment: bank credited amount+fee).
  Cash vouchers reject a fee (RPC + column check); `set_cash_document_bank_fees` is draft-only.
- `public.edit_posted_cash_document` gained a trailing `p_bank_fees numeric` argument — the parity
  test pins that signature. Shipped to Production 2026-12-30 (backup 52831530435, migrate
  52832190531, deploy 52832348061, tag prod-20261230-2020); all 670 existing vouchers have fee 0.
- Recreating a view with `create or replace view` loses `security_invoker`/`security_barrier`
  unless re-declared in `with (...)`; `pg_get_viewdef` never shows reloptions.
- Browser UI probes: `npm i --no-save playwright-core` + `/usr/bin/chromium`, session injected as
  `sb-<ref>-auth-token` in localStorage; `npm install --no-save` prunes previously installed
  no-save packages (it removed `pg`).

## Purchase invoice / journal schema facts (2026-12-30)
- The direct supplier invoice form keeps only quantity + accepted; the save path derives
  `received = quantity` and `rejected = quantity - accepted`, because
  `create_purchase_invoice_one_step*` rejects any line where received <> accepted + rejected.
- `documents` has no total/amount column — invoice totals are computed from `document_lines` plus
  header discounts. The posted purchase-invoice journal link is `purchase_invoices.journal_id`
  (`documents.journal_id` stays null), journal numbers are `PI-JV-<document_number>`.
- Journal tables: `journals` + `journal_lines` (line carries `account_code`); stock movements link
  documents through `source_document_id`, not `document_id`.

## UI conventions locked in 2026-12-30
- One control height: `--erp-control-height` 44px desktop / `--mobile-control-height` 38px phone.
  Any new field/button must resolve to it, or `check:css-conflicts`/visual walk will show drift.
- Invoice one-step line template keys on label count (`:has(> label:nth-of-type(7))`), because the
  same row carries 1-2 buttons depending on context. Do not reintroduce button-count selectors.
- Voucher fee UI: fee belongs to a bank/wallet tender row; totals box reads gross / fee / net.

- UI control height is a single token (`--erp-control-height`, currently 35.2px) but compact-density
  rules and vertical paddings silently override it — always grep for `min-height: 3xpx !important`
  and `padding: <n>px <n>px` on controls after changing it. `textarea` must keep its own CSS owner.
- Cash voucher bank fees are per tender (`cash_document_tenders.bank_fees`) with the document value as
  a sum mirror; posting nets each row and emits one 6130 line per row, and ignores the document fee
  whenever any row carries one.

## Design system is now enforced, not just documented (2026-12-31)
- The binding design standard is `docs/DESIGN_FOUNDATION.md` §§11–16 (control-height tokens with a
  recorded-exception list, hover policy, form/notes order, filters + warehouse section order, the
  enforcement chapter, changelog). AGENTS.md and PROJECT_RULES.md both point at it and
  `check:design-system` asserts they keep doing so.
- `npm run check:design-system` is inside `check:all` (81 steps now). It fails on: missing doc
  chapters, a §11 token not declared exactly once in `ux-polish.css`, a height token redefined in
  another layer, a raw `min-height: 28–48px` on a control outside the exception list, any `:hover`
  outside the allowlist, a hand-written notes `<textarea>`, or rule files losing the reference.
- Hover allowlist (all 21 remaining `:hover` rules fit it): workspace-tab-close, search-select-clear,
  erp-select-option, product-picker-list, erp-date-pick, notification-delete, global-filter-clear,
  row-icon-button, nav-order-actions, menu-toggle, account-action, clickable-document-row,
  product-name-link/balance-value-link, and the three navigation cards (treasury-summary-card,
  crm-card, dashboard-financial-card-clickable). Those three must keep their hover — `check-treasury-wallets`
  requires it, and it is their only click affordance. `tbody tr:hover`, `.shortcut:hover` and
  `.table-sort-button:hover` were deleted at source.
- Mobile trap: `.reports-page .report-filters:not(.filters-open) .report-filter-fields` hides filter
  fields on phones; pages without a `report-filter-toggle` (the movement timeline) must be excluded
  from that rule, otherwise their filters are unreachable at 390px.
- Warehouse hub order is Items → Movements & Balances → Warehouses and the permission-based landing
  tab priority in `App.tsx` (products before inventory) must match it, or the first tab is not selected.
- Tooling quirk: `npm run check:all` and `npm run build` fail on the ignored `.env.local` unless
  `MSF_ALLOW_QA_TEST_DATABASE=1` is exported (check:env-isolation demands the explicit opt-in).
- Live read-only UI verification without touching the DB: `npm run preview -- --port 12000` on the
  fresh `dist`, then playwright-core + `/usr/bin/chromium` with `.scratch/state.json` (supabase-js
  localStorage session) replayed under `http://127.0.0.1:12000` (`.scratch/lib.mjs` rewrites the
  origin). `vite.config.ts` already allows `.all-hands.dev` hosts.

## Touch tap-vs-scroll (design system §17, 2026-12-31)
- Root cause of "dropdowns open while scrolling": `src/lib/searchableSelect.ts` opened the list in a
  capture-phase `pointerdown` listener AND called `preventDefault()` there (blocking the scroll), while
  `SearchSelect`/`ProductPicker` opened on `onFocus` (the browser focuses text inputs at touch start).
- Fix lives in `src/lib/tapIntent.ts` (`TAP_MOVE_LIMIT` 10px, `TAP_TIME_LIMIT` 700ms, `isTapAborted`,
  `useTapGesture`). Open on `pointerup`/tap only; `pointercancel` drops the pending tap. The native
  picker is cancelled on `touchend` (iOS opens it there) via a 500ms `pickerGuardUntil` window set on
  the tap that opened the list — do not move `preventDefault` back to pointerdown.
- `useTapGesture().focusedByPointer()` is what keeps keyboard focus opening the list while touch
  focus does not; `onBlur` in both components also skips closing while `document.activeElement` is
  inside the list.
- Testing recipe that actually works in this sandbox: Playwright context with `hasTouch:true,
  isMobile:true`, then CDP `Input.dispatchTouchEvent` sequences for drags (touchStart → N touchMove →
  touchEnd, 16ms apart). `Input.synthesizeScrollGesture` does NOT scroll the `.content` element here,
  and `page.touchscreen.tap` is fine for taps. The scroller is `main.content`, not the document.
- Tapping an already-open native select cannot toggle it closed: the select gets `erp-select-hidden`
  and the popup's search input covers the same box, so the second tap lands on the popup (pre-existing
  behaviour). Tapping outside closes it.

## Button text containment (§18, 2026-12-31)
- `src/ux-polish.css` "geometry lock" (the last CSS block) is the single owner of control
  heights: text buttons get `min-height` only; inputs/select/`row-icon-button` keep `height`.
  Do not reintroduce `height:` on `.catalog-button`/`.primary-button`/`.export-excel-button`/
  `.clear-filters-button` — a wrapped label then paints outside the button (this was the
  "كشف حساب طرف" phone bug). `check-design-system` fails on it.
- Phone dashboard quick actions sit in **two equal columns** (`repeat(2, minmax(0,1fr))`) with the
  lone last chip spanning the row (`:last-child:nth-child(odd)`); dashboard scoped only. The old
  fixed 3-across contract is gone on purpose — it squeezed labels into 119px cells.
- Corrected 2026-12-31: a wrapped label only escapes the box while the control has a locked
  `height`. With `min-height` only, a grid track DOES grow (measured: English chips 45px, text
  inside). The earlier "box can never grow" conclusion was an artifact of the geometry lock.
- Production deploy is only via `production-deploy.yml` (workflow_dispatch on main): it rebuilds with
  the production Supabase env, refuses Test refs, verifies the live asset and tags `prod-YYYYMMDD-HHMM`.
  Verify the result read-only by fetching the live `/assets/index-*.css` (the CSS is a separate asset,
  not in the JS bundle) and grepping for the new rules; never sign in to production with Test creds.
- Reusable verification trick: inject preferences via localStorage
  (`ms-factory-dashboard-shortcuts`, `ms-factory-language`, `ms-factory-density`) instead of
  writing `ui_preferences` on Test.

## UI fix session (2026-12-31)
- Account edit is the full chart editor for every row; the old name-only treasury modal is gone.
  Changing an account name also updates the linked `cash_boxes`/`bank_accounts`/`wallet_accounts`
  name (bank columns are `bank_name_ar/en`, not `name_ar/en`).
- `product_types` system rows are immutable by RLS (`is_system=true`); the UI labels them
  «نوع أساسي — ثابت» and only custom rows get edit/toggle/delete. Do not offer edit on system rows
  unless a migration adds a guarded rename path.
- Search fields expanding on focus was a CSS grouping bug: `.form-notes { grid-column:1/-1;
  width:100% }` was accidentally grouped with `:focus-visible` selectors. Keep `.form-notes`
  standalone; `check-design-system` now guards it. Browser autocomplete suggestions are wanted.
- Production deployed at tag `prod-20261231-2230` (commit 7b3569aa), live assets
  `index-wqZ4pfWO.js` + `index-OeftKIu9.css`; no DB changes in this UI-only session.
## Current state (2026-12-31, end of day)
- Production latest: tag `prod-20261231-2230` (commit 7b3569aa), assets `index-wqZ4pfWO.js` +
  `index-OeftKIu9.css`. Earlier the same day `prod-20261231-1637` shipped the §18 button-containment
  + two-column quick actions (`index-Cv4E7iNq.js` + `index-DDSP-rDG.css`); tags `-1901` and `-1919`
  followed it.
- Preview `ms-factory-erp-dev` was last deployed by me with the §18 round (version `c6f31f9b…`,
  `index-D9PZ322e.js`); later dev deploys exist (touch-zoom, treasury) — re-read the Worker version
  before quoting one.
- No migrations or data writes in any of these UI sessions; Test and Production schemas unchanged.
- Open items: owner phone acceptance of the two-column quick actions; production write-UAT needs
  explicit approval.
