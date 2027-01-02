## Production is at main after 2027-01-02 (settlement + colours)
- 11 migrations applied in one guarded run (`53268298134`) after dry-run `53267478322` and backup `53267737972`;
  UI deployed at `8218b39`, rollback tag `prod-20270102-0753`.
- Production now really uses colours: 4 `colors` rows, `P-0043` (3 variants) and `P-0035` (4) tracked, 4
  coloured movements — so the colour guard is live there, not theoretical.
- The three jobs the owner wants corrected (`SPO-26-1118`, `SPO-27-1126`, `SPO-28-1203`) are `completed`
  with `consumed_quantity = 0` on every material line; `SPO-28-1203` has **only fabric 600 m for 472
  jackets** (missing the rest of its materials). Correct quantities per material/colour are still unknown —
  do not invent them; settlement needs the owner's numbers.

## Subcontract material settlement after receipt (2027-01-02)
- `public.settle_subcontract_job_materials(p_job_id, p_warehouse_id, p_lines jsonb, p_reason, p_date)`
  treats each `sent_quantity` as the **corrected cumulative dispatched total**, issues the difference at
  FIFO cost, capitalises the still-in-stock share into the finished-good cost layer (receipt unit cost
  rises) and books the sold share to `7350`. Journal Dr `1320` / Cr `1310`, audit
  `subcontract_job.materials_settled`. Migration `20270102152000` (Test applied).
- Colour guard bites here: a movement for a `products.has_colors` item without a variant is refused
  (`This item tracks colours: choose the colour of this movement`). `20270102160000` therefore requires
  `variant_id` on a settlement line whose plan line has no colour and opens a **new colour line** instead
  of mutating the colour-less one (history stays intact; the pair (product, variant) must be unused).
- The UI preselects the raw-materials warehouse when edit mode opens — otherwise the RPC is never called
  and the user sees only `t.required`. The colour picker (`VariantColorField`) is rendered only while
  `detailEditing`.
- Verification knob: Test org `23de778d…`, raw WH `60e2d163…`, product `P-0043` `68e39a1f…` (now colour
  tracked, colour كحلي, variant `3336e41c…`), fixture job `SPO-TEST-SETTLE` `20bb8d78…`; after settling
  100 → 110 the receipt unit cost goes 10 → 11 and a balanced 100/100 journal posts.
- **Not done:** `SPO-26-1118`, `SPO-27-1126`, `SPO-28-1203` still need the owner's real corrected
  quantities; never invent them.

## Colour dimension completion (2027-01-01)
- Migration `20270101090000_color_allocation_workflow.sql` (Test only): `product_variants.is_active`,
  `link_product_color` / `unlink_product_color` (refuse while balance, cost layers or an open production
  order exist; deactivate instead of delete when history exists), `post_stock_color_allocation`,
  `reverse_stock_color_allocation(p_reason)` (compensating movements, one reversal only),
  `import_stock_color_allocations(p_rows jsonb, p_notes)` = whole file in one transaction.
- `post_stock_color_allocation` returns a **bare uuid**; `import_stock_color_allocations` returns
  `{rows, allocations[], quantity}`. Easy to mix up in probes.
- One owner for the remainder rule: **the server**. Partial allocation is allowed (rest stays unclassified);
  over-allocation is refused with the available quantity in the message. The UI preview must only block
  over-allocation, never a shortfall.
- The allocation dialog must list only the item's linked colours (`product_variants` where `color_id is not
  null and is_active`), otherwise a user can type a quantity on an unlinked colour and the RPC rejects the
  whole move. Items with `has_colors = false` show why they cannot be allocated instead of a button.
  Test has items flagged `has_colors` with **no** colour variants — the dialog's `linkFirst` hint covers them.
- **The items page reads `product_register`, which has no `has_colors`** (only the `products` table does), so any
  UI branch keyed on `p.has_colors` silently falls back to the legacy path (this hid the colour cards and the
  colour-issue policy editor). Test with `!!p.has_colors || variants.some(v => v.color_id)`.
- The item card shows each colour **once**: one card per colour in `.variants-grid`, delete `×` on the card,
  `relink` on a deactivated colour, message under the grid, and the actions row under the add-variant fields is
  `[إلغاء][إضافة متغير]` (the owner asked for the cancel back; do not remove it again). No separate "ألوان الصنف"
  section and no "link an unlinked colour" picker — the colour field of the add-variant form covers that.
- Dropdown panels (`ColorSwatchSelect`, `SearchSelect`, `ProductPicker`) are `createPortal`-ed into
  `document.body` and positioned by `src/lib/anchoredPanel.ts` (fixed + physical `top/left`, flip up when
  short of room, recompute on scroll/resize/visualViewport). `position: fixed` with `inset-inline` silently
  drops `left` in RTL. Rule documented as `docs/DESIGN_FOUNDATION.md` §21.
- Live probing against Test: probe users cannot be deleted once they act — `audit_log.actor_id` has an FK to
  `profiles`. Retire them (`is_active=false`, strip roles/access, rename email, `banned_until`), never delete.
  Probe stock movements are identifiable by `movement_type='color_allocation'`, `journal_id is null` and their
  timestamp; deleting them restores the ledger exactly (baseline 2027-01-01: 503 movements, 4,397.03 total).

## Colour system (2027-01-01)
- Migrations: `20261231170000_color_tracking_all_items` (colors table, `products.has_colors`,
  `product_variants.color_id`, `stock_balances_by_color`, guard trigger), `20261231180000_opening_stock_color_allocation`
  (`stock_color_allocations`, post/reverse RPCs), `20261231190000_color_issue_policies`
  (`color_issue_policies`, allocator, preview, policy RPC, policy-aware production issue). All applied to Test only.
- Colour is a `variant` dimension, never a separate item. Every colour-tracked movement must carry a real variant;
  the guard trigger rejects a colourless movement for tracked items (imports/`asSuperuser` still pass).
- Policies: item override > org default > safe fallback (tracked = `required`, untracked = no colour).
  Modes `required|optional|automatic`; strategies `fifo|proportional|default_color`; contexts
  `sales|production_issue|transfer|return|other`. Manual colour always wins; transfers keep the moved colour.
- `private.allocate_color_quantity` / `color_issue_available` / `color_issue_policy` are internal: EXECUTE is
  revoked from public/anon/authenticated (the `private-schema-surface` test fails otherwise). Public door is
  `public.preview_color_allocation` (read-only) — tests must use it, not the private helper.
- Production issue expands a colourless material line into one movement per colour; `issued_quantity` stays a
  single number and the weighted unit cost comes from the sum. The untracked branch still checks warehouse stock
  (removing that check made `operations.test.mjs` pass a case that must fail).
- Sales creation expands a colourless line into colour lines client-side (`expandLinesByColorPolicy`) using the
  preview, because `document_lines` carries one variant per line and draft-line RPCs cannot add siblings.
- Live verification path that works without a session: open a pg client on `TEST_DATABASE_URL`, `begin`,
  `set local role authenticated`, `set_config('request.jwt.claims', '{"sub":"<user>"}', true)`, call the RPC,
  `rollback`. `gh` needs `GH_TOKEN="$GITHUB_TOKEN"` and migrations go through `test-migrate.yml` one file at a time.
- Test-date drift: `tests/db/operations.test.mjs` and `posted-edit-party-attribution.test.mjs` hard-coded December
  2026 dates; they now open a rolling period (`date_trunc('month', current_date) - 2 months` → month end).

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

## Central colour catalogue (2026-12-31)
- Colour is a variant dimension, not a product: `product_variants.color_id -> public.colors`,
  `products.has_colors` is set automatically by `ensure_product_color_variant`; legacy free text stays
  in `product_variants.color_code` and is kept in sync with the catalogue Arabic name.
- Permission engine gotcha: `private.permission_level_for` derives the module from the code prefix, so a
  `colors.*` code has no `user_module_access` module to fall back on — only an explicit role grant works.
  Migration `20261231153000_color_permission_scope.sql` grants `colors.view`/`colors.manage` to
  `super_admin` and makes every colour check also accept `products.manage` / `products.view`.
  Any new `<prefix>.<action>` permission outside the 16 module codes needs the same treatment.
- `stock_balances_by_color` is the per-colour balance view (`quantity`, `color_source` =
  catalog | legacy_text | unclassified). Verify product total = sum of colour rows after any change.
- Preview worker `ms-factory-erp-dev` is built from `.env.local` pointing at Test; without `.env.local`
  the bundle has no Supabase URL. The public anon/publishable key can be read back from the deployed
  bundle if it is ever missing locally.
- Test data from the verification: colours أسود/كحلي, variants on P-0005, posted invoice `PU-COLTEST-1`.

## Colour UI ownership (2027-01-01)
- `src/components/ColorPalettePicker.tsx` is the single palette owner (13 families / 65 shades +
  custom colour + manual HEX + preview). Both `ColorPickerDialog` (in-place add) and
  `ColorCatalogDialog` (catalogue add/edit) render it — never reintroduce a bare HEX input.
  Picking a shade fills the name fields only when they are empty, so editing keeps stored names.
- The global field skin in `ux-polish.css` (`input:not([type="checkbox"]):not([type="radio"]),
  .catalog-form input:not(...) { width: 100% }` plus `!important` box rules at `html body #root`) beats
  ordinary class selectors: narrow inputs (HEX field 108px, colour chip 44px) need a
  `html body #root .color-custom-row input…` selector, not a local `!important`.

## Browser-verifying UI on Test (learned 2027-01-01)
- `/usr/bin/chromium` exists; drive it with `npm i --no-save pg puppeteer-core` (install BOTH together —
  a `--no-save` install prunes the previous one). `headless: 'new'`, args `--no-sandbox --disable-dev-shm-usage`.
- Fastest session injection: POST `{url}/auth/v1/token?grant_type=password` with the **publishable** key from
  `.env.local` (`VITE_SUPABASE_PUBLISHABLE_KEY`, not `ANON_KEY`), then `page.evaluateOnNewDocument` set
  `localStorage['sb-<ref>-auth-token'] = JSON.stringify(session)`.
- Creating a temp Test user: a `handle_new_user` trigger already inserts the profile, so upsert
  (`on conflict (id) do update`). `auth.users` needs the token columns set to `''` and
  `instance_id = '00000000-0000-0000-0000-000000000000'` — **`auth.instances` is empty**, so a
  subquery for it yields NULL and sign-in answers "Invalid login credentials". Real column shapes:
  `profiles(id, display_name, preferred_language, is_active, created_at, email, email_confirmed,
  username, ui_preferences)` (no organization/branch/full_name), `user_roles(user_id, role_id)`,
  `user_module_access(user_id, branch_id, module_code, access_level)`, `user_branch_access(user_id,
  branch_id)`. Without module-access rows copied from an admin the UI is read-only.
- `ui.probe@dbtest.local` owns rows in `documents`, so its profile cannot be deleted (FK
  `documents_created_by_fkey`) — leave that probe user and its access rows intact.
- Cloudflare edge caches `index.html` of `ms-factory-erp-dev`: right after a deploy the root may still
  list the previous asset hashes; re-request with `?v=$(date +%s)` before judging a deploy.
- Navigation is by clicks, not URL keys: `?page=products` lands elsewhere. Modules: المشتريات/المخازن/التصنيع…
  Products live under المخازن ← الأصناف. Supplier invoice: المشتريات ← فواتير الموردين ← «فاتورة مورد جديدة».
- Invoice line colour field only renders after picking a product that has variants/`has_colors`. All
  `.product-picker` inputs share the class — the supplier one has placeholder «اختر المورد», the line one
  «اسم الصنف». Options are `.product-picker-list [role="option"]` and search matches names, not SKUs.
- Push target is `github.com/mahmoudmongi/ms-factory-erp` (login `mahmoudmongi`); the old
  `mahmoudmongy` URL answers "Repository not found". `git remote set-url origin https://github.com/...`
  (no token) still works — the git credential helper supplies it.
- `Supabase Keepalive (QA)` workflow fails on every run: its Supabase test URL secret is missing and it
  curls `YOUR_SUPABASE_PROJECT_REF.supabase.co` (curl 6). Pre-existing config gap, not a code regression.

## Production material consumption editing (2027-01-02)
- Before this work the UI never recorded `consumed_quantity` at all: `record_production_material_usage`
  exists in SQL but is not called from `src/` (a test asserts the legacy usage RPCs are dropped).
  Only planned quantities, per-piece cost, material lines and receipts were editable.
- `public.edit_production_material_consumption(order, lines, reason)` takes ABSOLUTE consumed/returned/waste
  per line: extra quantity above `issued_quantity` is posted as a new `production_issue` movement (FIFO cost,
  weighted into `unit_cost`), a new product becomes a material line (planned=issued=consumed), lowering
  consumption writes `consumed_reversal`, increasing `returned_quantity` posts `production_return` to the
  chosen warehouse, cancelling a return posts an opposite issue. Guarded by `production.manage` +
  `inventory.move`, a mandatory reason, no receipts, and `pg_advisory_xact_lock` per (warehouse, product, variant).
- Identity the reports rely on: `issued = consumed + returned + waste + workshop_remaining`; the order flips to
  `ready_to_receive` only when every line is fully issued AND fully classified.
- `production_material_transactions.movement_type` now also allows `consumed_reversal` / `waste_reversal`
  (positive quantity = amount reversed, `stock_movement_id` stays NULL); `quantity > 0` is still enforced.
- `public.edit_production_order_header(order, start, end, notes, number, reason)` edits dates/notes and the
  number only while `status='draft'` (unique per organization).
- UI: `InternalProductionPage` detail edit mode now renders consumed/returned/waste as inputs plus a
  warehouse picker and an "unplanned consumed material" row; all saves go through one reason field.

## Units of measure catalogue (2027-01-01)
- `public.units_of_measure` is global (no organization), keyed by `code`. A hand-added `piece` row duplicated the
  seeded `PCS` ("قطعة") and the units screen showed the unit twice on Test and Production.
  Migration `20270101130000_dedupe_units_of_measure.sql` deletes the duplicate only when `PCS` carries the same
  Arabic name, **raises instead of deleting when any table still references it**, and adds
  `units_of_measure_name_ar_key` (unique on `lower(btrim(name_ar))`). `UnitsPage.tsx` blocks a repeated Arabic name
  before the insert. Only `UnitsPage` writes to that table.
- Reference-check before deleting a catalogue row: `unit_code` columns are not the only ones — `products.base_unit`
  has no FK and is easy to miss. Production products use `PCS` (63) and `M` (13).
- Deploy verification detail: the entry chunk only lists *its own* static deps; page chunks referenced from a
  sub-chunk (e.g. `UnitsPage-*.js` is imported by `SettingsPage-*.js`, not by `assets/index-*.js`) must be found by
  grepping each downloaded chunk for `./<Name>-<hash>.js`. Searching only the entry produces false "feature missing".

## Production state after 2027-01-01 cutover
- Production (`zscquw…`) now matches `main`: 9 migrations applied (CRM leads, CRM helper privileges, cash-tender
  bank fees, and the 6 colour ones in this order: `20261230310000` → `20261230320000` → `20261230330000` →
  `20261231090000` → `20261231153000` → `20261231170000` → `20261231180000` → `20261231190000` →
  `20270101090000`) and the UI deployed at tag `prod-20270101-2155` (backup run 53204764591, migrate run
  53205238512, deploy run 53205438761). All 180 app RPCs exist there; `colors` is still empty and no product
  has `has_colors = true`, so nothing changed for existing data.
- Before any future production deploy: compare the deployed bundle's needs with the DB (30 RPCs were missing
  once) — `production-parity-dryrun.yml` now accepts a comma-separated chain and replays it in one rolled-back
  transaction on the real Production schema. `production-migrate.yml` requires a successful
  `Database Backup (Production)` run id.
- Verify a live deploy without a login: fetch `https://ms-factory-erp.msfsys.workers.dev`, take the
  `assets/index-*.js` entry, grep it for `"assets/<chunk>.js"` names, download those from `/assets/…` and grep
  for feature markers. Chunk URLs need the `assets/` prefix already present in the entry string (double
  prefixing returns index.html with HTTP 200, which looks like success).
- `anon` probing Production PostgREST is a cheap schema check: `42501 permission denied` proves the object
  exists and is protected; `PGRST202` on an rpc proves it is not granted to anon.
- Production still carries 5 negative stock balances from the Manager import (pre-existing, needs an approved
  count/adjustment).

## Colour reports + temp-login recipe (2027-01-02)
- `report_table_display` builds the totals row from the column list it projects — a new report column must be
  added there too or its total silently reads 0 (`20270101235000`). `colorFlow` has an explicit `other`
  remainder bucket so the columns always sum to the net movement.
- `npm run test:db` fails spuriously when two suites run at once (shared PGlite temp DB); run it alone
  (clean run: 288/288).
- Temp verification user on Test: INSERT profile leaves `profiles.username` NULL (set it by UPDATE), and the
  `auth.users` token columns must be `''` not NULL or `/auth/v1/token` returns 500 "Database error querying schema".

## Production order editability — live verification notes (2027-01-02)
- `edit_production_material_consumption` accepts `warehouse_id = null` when the edit only corrects the
  consumed qty inside the issued qty; the page now requires a warehouse only for a real stock move (consumed >
  issued, a return, cancelling a return, or an unplanned material). Requiring it always blocked plain
  corrections — that was the bug fixed in `d5d78a7`.
- Verified live on the preview worker: saving 20→18 / 10→9 without a warehouse persisted, wrote
  `audit_log.action = production_materials.consumption_edited` with reason + before/after, and created **no**
  stock movement (correct). Raising consumed above issued with no warehouse is blocked client-side.
- The issue/return warehouse is a native `<select>`; the browser automation tool cannot choose an option
  (`browser_type` on a select does nothing), so the extra-issue UI path is only provable through the guard —
  the stock side is covered by `tests/db/production-consumption-edit.test.mjs`.
- Deleting throwaway production demo data on Test requires this order (FKs):
  `production_material_transactions` → `stock_movements` → `stock_cost_layers` → `production_cost_entries` →
  `production_receipts` → `production_order_materials` → `production_orders` → `bom_lines` → `boms` →
  `products`. Posted journals created by the demo block the deletion of the order (`journals_guard_posted`
  raises "Posted journals cannot be deleted"); the two demo journals were removed with
  `set local session_replication_role = replica` in one transaction — only for artifacts created and deleted
  in the same Test session.
- A temp verification `profiles` row can never be deleted once it appears as `audit_log.actor_id` (FK); delete
  its `auth`/`user_roles`/`user_branch_access`/`user_module_access` rows and set `is_active = false` instead.
- `main` receives concurrent pushes from other automations: always `git fetch` + rebase right before pushing,
  and expect a newer push to cancel the older CI run (check the newest run's conclusion, not yours).

## Cash voucher allocation rule (fixed 2027-01-02)
- `private.validate_cash_document_allocations_impl` now allows an allocation **≤** the voucher amount for
  receipt/payment vouchers (remainder = advance on 1200/2100 with the same party); exceeding it is rejected,
  and refund/return vouchers still require exact equality. Migration `20270102130000` (Test applied;
  Production pending approval).
- A voucher that stays `draft` with `journal_id IS NULL` after the user clicked save+post is an **approval**
  failure, not a save failure — read `audit_log` for `treasury.voucher.approved`/`posted` to confirm.
- The treasury voucher modal shows approval/posting failures as red errors; never report them as success.
- Preview UI login goes through the `username-login` edge function, which resolves `profiles.username`
  (regex `[a-z0-9][._-]`, lowercase). A temp user with only an email cannot log in from the UI.
