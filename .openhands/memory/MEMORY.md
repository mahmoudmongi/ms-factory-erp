# MS Factory ERP — project memory

> **Resume point for a new session:** `docs/project-knowledge/17-WORK-HANDOVER.md` — current state,
> open items (P1 = verify the `TEST_DATABASE_URL` project ref before any DB write), rules, ready tools.

## Repo shape
React 19 + Vite SPA (`src/`), Supabase/Postgres backend (`supabase/migrations/`, 491 files),
manual `?page=` routing in `src/App.tsx`, no state library. Branch rule: work on `main` only,
never open PRs/branches.

## Environments (authoritative, changed 2026-12-25)
- Production = `MS-Factory-ERP` = `zscquwqjcjdzswbwzvsc`; Worker `ms-factory-erp`.
- Test = `MS-Factory-ERP-QA` = `kgnucuzqiauufyiageez`; Worker `ms-factory-erp-dev`.
- Never treat `zscquw` as Test and never point local `.env.local` at it. Do not keep database URLs or
  passwords in this file.

## Test-data surgery (how changes reach the Test DB)
- Writes/repairs have no local credentials and run through GitHub workflows:
  - `.github/workflows/test-data-repair.yml` — inputs `sql_file` + `confirm=RUN_TEST_REPAIR`;
    takes a `pg_dump` backup, uploads it, then applies the file. Whole run ≈ 2–8 min but the
    Actions API often reports `in_progress` for several extra minutes after the job finished;
    check `actions/runs/<id>/jobs` steps before assuming it is still running.
  - `.github/workflows/test-sql-read.yml` — read-only; **rejects** any file whose lines start
    with insert/update/delete/alter/drop/create/truncate/grant/revoke/comment/do/call.
    RPCs that need `auth.uid()` (e.g. `inventory_fifo_aging`) fail with "Authentication required"
    — query the tables directly instead.
  - Dispatches resolve `ref: main` at push time; if a run checked out the previous commit, the
    push had not propagated yet — just re-dispatch.
- Reading a run log: `curl -sL -H "Authorization: Bearer $GITHUB_TOKEN" .../actions/jobs/<job_id>/logs`,
  then strip the timestamp prefix with `sed 's/^[0-9T:.Z-]* //'`.

## Verification commands that matter
- `npm run test:db` = replay of every migration on PGlite + 156 tests, ~4 min (measured
  2026-12-24), writes nothing to QA/Prod. `npm run check:all` = 74 contract checks (not 65),
  ~2 min. `npm run typecheck`. `npm run build` runs `check:all` first via `prebuild`.

## Data quirks learned the hard way
- Imported Manager invoices carried placeholder notes (`Direct sales invoice`); the real
  description lives in `معاملات Manager.xlsx` column «البيان», and for ~25 invoices only the
  line items («البند») exist. Manager refs are stored as numbers (1.0) in some rows, so match
  on the integer string and on `MGR-SI-<ref>-%` for split documents.
- Inventory aging (`inventory_fifo_aging`) is `as_of_date - stock_cost_layers.layer_date`; any
  layer rebuild must use `stock_movements.movement_date`, not `now()`, or every layer lands in
  the 0-30 bucket.
- Replaying FIFO must carry a deficit when issues precede receipts, otherwise the rebuilt layers
  hold more quantity than the movement balance (observed 4,616 vs 4,422).
- Same product split across PUR and FG warehouses is what produced negative FG balances; the
  fix is moving the purchase movements to the warehouse the item is sold from, not adjusting
  balances (balances are derived from `stock_movements` only).

## Manager reconciliation facts (learned 2026-12-24)
- **Before any manual 2100 journal, check `purchase_returns`.** Manager debit notes were imported as
  posted `purchase_returns` (MGR-PR-1..9) whose journals (MGR-MJ-DN2-*) debit 2100 and credit 4900.
  `party_balances` excludes those journals and counts the return totals instead, so an extra manual
  2100 debit double-reduces the supplier.
- `purchase_return_lines` came from the import with `receipt_line_id` and `stock_movement_id` NULL and
  no `purchase_receipts` at all (0 rows) — so imported returns never moved stock; the stock import
  produced separate stock-count shortage movements. Fix = link the movement to the return line
  (`purchase_return_id`, `purchase_return_line_id`, `stock_movement_id`, `journal_id = null`), never
  post a new AP journal.
- `MGR-ADJ-MANAGER-FINAL` forced every P&L/stock account to Manager's figures; «تخفيض خسائر فروق
  الجرد إلى 1,029.04» means 6400 must stay at 1,029.04 (suspense is 3900 «معلق»).
- Owner decisions (2026-12-24): all 8 shortage movements (228.2 units, incl. اكسفورد 51 / بنجالين 5 /
  قماش بسكوتة 2.2) are `stock_write_off` (هالك), NOT purchase returns — the imported MGR-PR-* documents
  stay without stock movements by design.
- Genuine write-offs stay `stock_write_off` (labels in `src/lib/labels.ts` + `ReportsPage.movementLabel`);
  a write-off never moves goods to the SCR scrap warehouse (that would break the Manager stock total).
- `party_balances()` needs `auth.uid()`; in repair SQL compute 1200/2100 balances from `journal_lines`
  plus `purchase_returns`/`documents`, excluding journals whose id is a return's `journal_id`.
- `purchase_invoices` has **no** `party_id`; the supplier is on `documents.party_id`, lines in
  `document_lines`. `financial_periods` uses `period_code`. `min(uuid)` does not exist — use a scalar
  subquery. `purchase_receipts` has `purchase_order_id`, not `document_id`.

## Doc baseline (verified 2026-12-25)
- Repo: 491 migration files, 74 `check:*` contracts, 156 PGlite DB tests.
- Live catalog snapshot: 106 public tables (all RLS), 191 policies, 254 non-trigger public
  functions (250 authenticated-executable), 11 views all with `security_invoker`, 0 float/double
  columns, 0 anon table grants and 0 anon-executable public functions.
- The earlier `security_invoker` regression is fixed and verified after `20261224170000`; do not
  repeat the old "5/11 views" warning without a fresh query.
- `public.login_rate_limits` exists on Test and Production; both use the 5-attempt/15-minute
  `consume_login_attempt`/`reset_login_attempts` functions.
- Migration ledgers still diverge from the repo (Test 445 / Production 455 vs 491 files); objects
  exist, but do not edit `supabase_migrations` by hand.
- `README.md` carries the current verified counts; `AGENTS.md` is at 491 files / 74 checks.
- `.openhands/memory/MEMORY.md` had been overwritten with MS Factory **card** content; restored
  from HEAD on 2026-12-24 (the card copy is preserved in `archive-ms-factory-card-2026-12-22.md`).

## Audit findings on Test (2026-12-24)
- **`documents.document_type` for sales invoices is `sales_invoice`, not `sales`.** A probe using
  `'sales'` reports zero sales and makes invoices look line-less — a false alarm I raised once; the data
  was fine (155 sales invoices / 224 lines, 97 purchase invoices / 151 lines).
- Before every manual 2100/1200 entry check `purchase_returns`/`sales_returns`: imported returns already
  carry their journals (MGR-MJ-DN2-*), and `party_balances` counts return totals instead of those
  journals — an extra journal double-books the party.
- After the 2026-12-24 repair: customers 130,779.00 = GL 1200, suppliers −16,027.52 + subcontractor
  −54,676.20 = −70,703.72 = GL 2100, 0 unbalanced journals, stock 4,422.03 (matches Manager item by item).
- Owner's classification (matches Manager's stock summary): اكسفورد 51 / بنجالين 5 / قماش بسكوتة 2.2 are
  purchase returns linked to MGR-PR-1/2/3; the other 170 units are `stock_write_off`.
- `private.document_net_amount(uuid)` resolves an invoice amount from its lines or, if absent, from the
  1200/2100 line of its journal; used by `party_balances` and `dashboard_invoice_outstanding`.
- Known gaps: 9 purchase-return + 11 sales-return lines have no stock movement (owner decided to leave them;
  the flows are netted elsewhere and every closing quantity matches Manager).
- **Do not "round" 1310.** Manager's own analysis values the Armani PO-29 draft at 17,606.28 and totals
  522,718.21; the books hold 17,606.2761 and 522,718.21 exactly. An earlier 0.0061 correction was reversed.
- Inventory review 2026-12-24: 73 items match Manager quantity-wise (4,422.03) and the 22 stocked items match
  value-wise (505,111.93 + 17,606.28 WIP). Only six items differ in movement *classification*
  (debit/credit-note pairs vs stock-count adjustments), all quantity-neutral.

## Operations log 2026-12-25
- Test login outage: missing `login_rate_limits` caused `username-login` 503. Applied
  `20261224152000_login_rate_limit.sql` + `20261224153000_login_rate_limit_five_cleanup.sql`;
  fake-user call now returns 401. Verification run `51786436184` showed table, RLS and function
  grants correct.
- Production: applied the same two migrations after backup run `51717332962`; table and index
  already existed, so the idempotent run only re-asserted functions/grants (`51787307368`).
  Production fake-user login returns 401; a real-user login test is still owed.
- UI: item catalog and inventory balances show purchase price / total cost (source
  `inventory_valuation`); table cards and warehouse cards are compacted for ≤1024px and ≤760px.
- Production deployed from `main` at `06a1e29` (run `51787800045`, asset
  `/assets/index-_Q-0Fexx.js`, HTTP 200).
- Environment swap: both Workers now serve the correct project and Auth is configured for both;
  remaining Test setup is Storage/Realtime/pg_cron plus QA-data cleanup.

## Engineering study reference 2026-12-25 (`docs/project-knowledge/`)
- A full reverse-engineering reference (17 files) now lives in `docs/project-knowledge/`; entry point
  `PROJECT-MASTER-CONTEXT.md`, index in `00-MASTER-OVERVIEW.md`. Read it before changing schema/RPC/UI.
  It is descriptive only — `PROJECT_RULES.md`/`AGENTS.md` still win.
- Measured at `26782c8`: `test:db` 156/156 (261s), `check:all` 74/74, `typecheck` and `build` clean
  (main chunk 554.76 kB / gzip 155.62 kB → Vite size warning). `deno check` not run (Deno absent locally).
- Live project (reachable via both `TEST_DATABASE_URL` and `PRODUCTION_DATABASE_URL`!): 106 tables all
  RLS, 191 policies, 256 public + 265 private functions, 11 views all `security_invoker`, 0 anon grants,
  0 float columns, 0 unbalanced journals, TB 20,265,230.66 balanced, stock 4,422.03 qty / 522,718.21 FIFO.
- **`TEST_DATABASE_URL` currently points at the Production project `zscquw…`** — never assume a local
  "test" script is safe; check the ref first.
- **Missing COA accounts referenced by code:** `1210` (input VAT), `2240` (freight payable), `7350`.
  Any freight/VAT purchase invoice or cost-order voucher will fail with `23514` until they are created.
- **`20261224090000_document_notes_placeholder_guard` is NOT applied live** (no `private.normalize_document_notes`,
  no trigger on `documents`); every other repo migration out of the ledger was verified to exist by object.
- **No `needs_review` flag exists anywhere**; the documented "0.01 ⇒ needs_review" rule is not implemented
  (posting rejects at >0.02 inventory-vs-invoice difference instead).
- `production_orders = 0`, `boms = 0`: in-house manufacturing is code+tested only; subcontracting (27 completed
  jobs) is the only proven manufacturing path.

## Accounting cycle review 2026-12-25 (`docs/project-knowledge/16-ACCOUNTING-CYCLE-REVIEW.md`)
- Ledger structure is clean: 0 unbalanced journals, TB 20,265,230.66 both sides, GL 1200=130,779.00 and
  GL 2100=70,703.72 tie exactly to the party subledgers.
- **Time bomb: no financial period covers 2027** and `private.renew_open_financial_periods` only *shortens*
  open periods (never creates). Every posting fails with 23514 from 2027-01-01.
- **COA gaps that hard-fail posting:** `1210` (input VAT, purchase), `2240` (freight payable), `7350`
  (production scrap in cash-cost vouchers) are referenced by code but absent from `chart_of_accounts`.
- `7300` exists but has zero lines — the 5 `stock_write_off` movements were booked to 6400/4900 via stock-count
  journals (misclassification).
- Sales returns (11 docs / 174,280) post only 1200/4200: no COGS reversal, no stock re-entry.
- Subcontracting custody is not operational: 27 completed jobs, `subcontract_job_materials` sent 15,397.41 with
  consumed/returned/waste = 0 and `subcontract_operation_custody_transactions` empty.
- No voucher uses tenders (0 rows for 519 vouchers) → `assert_treasury_source_balance` never runs; account
  1110 hit a −130,327 running balance on 2026-12-23.
- Settlement: invoice-level outstanding from vouchers (583,414) minus manual-journal pool (452,635) = GL 1200 —
  i.e. 78% of AR and 97% of AP are settled by unlinked manual journals and FIFO is computed on the fly.
  8 sales invoices + 1 purchase invoice are over-allocated (−161,330 / −19,250) and the view clamps it silently.
- 328 journal lines carry >2 decimals (0.8237 drift) — explains every 0.01 discrepancy between FIFO 522,718.21
  and GL 522,718.22 and in the balance-sheet check.
- Inventory GL accounts do not follow product kinds: 1330 nets to 0 while purchased_good stock is 40,612.
- 106 of 266 SECURITY DEFINER functions use `search_path = public, private, pg_temp` instead of `''`.

## Accounting hardening shipped 2026-12-25 (migrations 20261225100000..103000)
- **COA control accounts must not be derived from a parent row.** `insert ... from chart_of_accounts t
  where t.account_code='1200'` silently matched nothing when the parent was absent, so 1210/2240/7350
  never reached Production although `post_purchase_invoice_impl`/`post_cash_document_impl` hard-require
  them. Fix pattern used: `private.ensure_control_accounts(uuid)` + AFTER INSERT trigger on
  `organizations` + backfill. Any new required account should follow this pattern.
- **`assert_treasury_source_balance` runs on journal lines, not on `cash_document_tenders`.**
  It is injected just before `create_journal_draft_impl` and loops `jsonb_array_elements(v_lines)`
  where credit>0, so zero tenders does not disable it. The -130,327 on 1110 came from `REV-*`
  journals (reversals bypass the guard by design). Residual hole was `post_journal_impl`
  (manual journals) — now guarded for non-reversal, non-closing journals.
- `sales_return_lines.unit_cost` is **NOT NULL**; legacy "no cost" returns are 0, so guards must test
  `unit_cost <= 0`, not `is null`.
- `receive_subcontract_output_impl` absorbs `(sent - returned) * unit_cost` into FG cost but never wrote
  `consumed`; custody stayed open for completed jobs. Now the final receipt records the remaining
  dispatched qty as `consumed`.
- Test-suite side effect: tests that seed 1210/2240/7350 explicitly must use
  `on conflict (organization_id, account_code) do nothing` because the org trigger creates them.
- Production `supabase_migrations.schema_migrations` has 445 rows vs 491 repo files (313 repo versions
  unrecorded, 267 ledger versions with no file) — the ledger is **not** a mirror of state; function
  bodies are current. Compare objects, not rows, before any promotion.
- Verification baseline after these changes: `npm run test:db` 160/160, `npm run check:all` 74/74.
- **Applied on Production 2026-12-25** (owner-approved): COA 54→57, journals/lines/movements/custody rows unchanged,
  TB 20,265,230.66 = 20,265,230.66, GL 1200 130,779.00 / 2100 −70,703.72 / 1110 28,742.00, stock 4,422.03.
  The 4 versions are now rows in `supabase_migrations.schema_migrations`.
- Useful live-verification technique (no data left behind): run the posting RPC inside `BEGIN ... ROLLBACK`
  with `set_config('request.jwt.claim.sub', <profile id>, true)`; e.g. proving the treasury guard rejects
  Dr 6100 / Cr 1100 on an empty cash box with 23514, and that `reverse_journal` stays exempt.
  Connect with the `pg` client from `/tmp/pgq` (no `psql` in the image) and `set default_transaction_read_only=off`
  only for the applying session.
## DB test suite performance (measured 2026-12-25)
- `npm run test:db` = 160 tests ≈ 778s of sequential test time + 28×3.7s migration replay. It is CPU,
  not the migrations: replaying all 491 migrations takes only ~3.7s per file.
- One file dominated: `accounting.test.mjs` was 227s. Tests open their own DB (`openDb()` per test),
  so files can be split freely — but helpers declared *between* tests (e.g. `seedTaxSalesInvoice`) must
  be hoisted into every split file, and the splitter must keep the import prelude (lines before the
  first `const`).
- `scripts/test-db-shard.mjs --of 4 --group N` does LPT over measured per-file weights
  (+3.7s replay, 8s default for unmeasured files); CI runs 4 parallel jobs. Result: total run
  369s → 111s; slowest shard 102s.
- CI `db-invariants` also skips entirely on documentation-only pushes (git diff against
  `github.event.before`, DB-relevant prefixes only) — 6s instead of 344s.
## Financial periods = one rolling open period, 90-day headroom (owner decision 2026-12-25)
- Migration `20261225110000_financial_periods_90_day_buffer_and_watchdog.sql` (applied on `zscquw`):
  `renew_open_financial_periods()` sets `end_date = greatest(start, least(today[Cairo]+90, next open start-1))`;
  `ensure_financial_period_health()` self-heals and writes an `error_logs` row (source
  `financial_period_watchdog`, 24h dedupe) when headroom is lost or an org has journals but no open period;
  manual close trims `end_date` to today (audit `financial_period.end_date_trimmed`) so
  `close_financial_period_with_closing` keeps working (it rejects a future end_date with 23514).
- pg_cron: renewal daily `0 3 * * *` UTC (=05:00 Cairo winter, 06:00 summer; pg_cron has no
  `schedule_in_timezone` on this build) + watchdog `*/30 * * * *`. Posting window proved live:
  today..today+90 → exactly 1 open period.
- **`TEST_DATABASE_URL` IS Production** (`postgres.zscquwqjcjdzswbwzvsc`); Test project `kgnuc…` is not
  reachable (`tenant/user not found`). Any "apply to Test first" step in this sandbox actually writes to
  Production — check the project ref before writing, always.
- The `/tmp/pgq` probe client opens READ-ONLY transactions; use `apply.mjs`/`run.mjs` (same folder) with
  `set default_transaction_read_only=off` only for approved writes.
- Headroom is **configurable**: `organizations.financial_period_headroom_days` (0..1825, default 90),
  edited in Settings → Company Profile (`saveCompany` in `src/modules/settings/SettingsPage.tsx`).
  Trigger `organizations_apply_period_headroom` audits the change and re-runs the renewal immediately;
  the watchdog compares each org against its own value. Migration `20261225120000`.
- Regression tests: `tests/db/financial-period-renewal.test.mjs` (7 tests, ~21s).
- Company form geometry: `.catalog-form .settings-pair` / `.settings-field` / `.settings-check`
  (320px column cap, stacks under 760px) live at the end of `src/ux-polish.css`; the tax pair and the
  currency+headroom pair use them. `catalog-form label:has(> input[type=checkbox])` (styles.css) beats a
  plain `.settings-field .settings-check`, so scoped rules need the `.catalog-form` prefix.
- Deploy paths verified 2026-12-25: preview = `preview-deploy` workflow (Test bundle, Worker
  `ms-factory-erp-dev`, refuses `zscquw` in dist); production = `production-deploy` workflow (Worker
  `ms-factory-erp`, refuses `kgnuc`). URLs: `https://ms-factory-erp[-dev].msfsys.workers.dev`.
  Verify a deploy by checking the asset hash in `index.html` plus grepping the settings chunk for a new
  string (SettingsPage is a lazy chunk, not in the main bundle).


## Environment guard + sandbox quirks (2026-12-25, commit a650959)
- `scripts/check-env-isolation.mjs` now also compares `TEST_DATABASE_URL` vs `PRODUCTION_DATABASE_URL`
  project refs (pooler user `postgres.<ref>` or host `db.<ref>.supabase.co`) and fails on: Test on
  Production, Production on Test, or both equal. Local/self-hosted Postgres URLs are skipped with a
  note (no false failures), and missing vars keep the old behaviour — which is why `ci.yml` (no secrets
  passed to that step) cannot catch GitHub-secret drift yet; wiring the secrets needs owner approval.
- `scripts/check-env-isolation-tests.mjs` spawns the script in temp dirs; always blank
  `TEST_DATABASE_URL`/`PRODUCTION_DATABASE_URL` in the inherited env or the fixture inherits the real
  sandbox values.
- Fresh sandbox: `node_modules` may be empty, so `npm run test:db` fails *every* file in ~50ms with
  `ERR_MODULE_NOT_FOUND: @electric-sql/pglite`. Run `npm ci` first. `check:all` still passes without deps.
- Baseline after the guard: `check:all` 74/74, `test:db` 167/167 (~272s).
- The checked-out `.openhands/memory/MEMORY.md` can be an OLDER copy than `origin/main` (its working-tree
  edit deleted the Environments section and said 479 migrations). Check `git diff HEAD origin/main`
  before trusting or keeping local memory edits; reset --hard origin/main is the safe move when the
  local tree has no own commits (shallow grafted clone blocks `merge --ff-only` with unrelated histories).
- CI wiring done (commit fb863b7): the db-invariants job passes `TEST_DATABASE_URL`/`PRODUCTION_DATABASE_URL`
  secrets into `check:env-isolation`. Verified in run 51846956368 — both secrets resolve to distinct
  Supabase refs (no "does not resolve" note), so the GitHub secrets are correct.

## UI review environment facts (2026-12-25)
- **`TEST_DATABASE_URL` now works** (read-only queries fine on `postgres.kgnucuzqiauufyiageez`); the old
  "pooler tenant not found" note is stale.
- **Test Edge Function `APP_ORIGIN` = the preview worker origin only** (`https://ms-factory-erp-dev.msfsys.workers.dev`),
  so logging in from `localhost` fails with a generic "تعذر إكمال العملية" (CORS, no response). Review the UI on the
  deployed preview or add the localhost origin to Test's `APP_ORIGIN`.
- **`invoice_register` counts are slow**: a `HEAD` count with `Prefer: count=exact` takes 5.0-6.3s (5 measurements),
  and three of them fired together intermittently return **500**, so the register KPIs ("posted 0") are wrong for
  ~6s and pagination says 1/1 instead of 1/4. Counting from `documents` directly is the cheap fix.
- UI review tooling in this sandbox: `npm i --prefix /tmp/pw playwright-core@1` + `executablePath:'/usr/bin/chromium'`
  (system Chromium exists; no Playwright browser download needed). Full audit script pattern: 14 pages x 4 viewports,
  collecting console errors, >=400 responses, `scrollWidth-innerWidth`, unnamed controls, tiny fonts.
- Repeated logins trigger `429 Too many login attempts` on both projects (limit works); reuse a `storageState`
  instead of logging in per viewport.
- Test is missing `parties.address` (20261224130000) and `organizations.financial_period_headroom_days` (20261225120000)
  => preview shows an empty parties list with 400s; Production has both.
- Report: `docs/UI_REVIEW_2026-12-25.md`; log section "2026-12-25 (تكملة 5)".

## UI fixes executed 2026-12-25 (commits 056803c, bf064bf, 9e8352b, 9086101)
- Register KPI counts now read `documents` (0.57s) and keep `invoice_register` only for search-text/
  warehouse/min-max filters; count parity verified for 8 sales filter combos + 2 purchase ones.
- Currency labels are joined to amounts with U+00A0 at 133 sites (114 JSX, 11 export/print strings,
  8 template literals). Chromium splits "{n} {label}" below ~70px but never splits with nbsp; a word
  joiner (U+2060) after a normal space does NOT prevent the break.
- My first a11y count (17 unnamed inputs) was wrong: counting only `aria-label` ignores wrapping
  `<label>`, `placeholder` and `title`. Correct runtime audit = 1 unnamed control (accounting report select).
- The icon-only sidebar at 761-1024px is a documented design decision in `mobile-ux-overrides.css:159`
  (a 232px rail leaves ~670px for a 13-column register) - not a defect.
- **Local builds without `.env.local` carry no Supabase URL** (Vite only loads `.env*`, not `.env.example`),
  so `npm run build` output must not be deployed; visual verification needs the `preview-deploy.yml`
  workflow (workflow_dispatch) which builds with repo secrets.

## Post-fix verification 2026-12-25 (F7/F8 live)
- Test now owns `parties.address` + `organizations.financial_period_headroom_days` (applied one-by-one with
  `test-migrate.yml`; `private.ensure_financial_period_health` and trigger `organizations_apply_period_headroom`
  were created by the headroom migration even though `20261225110000` was never applied to Test).
- The amount/currency join needed three more patterns beyond `currencyLabel(`: `</span> <span
  className="currency-suffix">` (24), `} <span className="currency-suffix">` (25) and the compact
  `" "+currencyLabel(` (14). Verified on the preview: 693 amount+currency pairs, 0 split, at 390/902/1440.
- `supabase-js` puts the fetch error itself on `FunctionsHttpError`/`FunctionsFetchError.context`, so testing
  `context` for truthiness never detects a network failure - require `context instanceof Response`.
- `scripts/check-contrast.mjs` is now part of `check:all` (75 checks): 22 token pairs >= 4.5:1 in both themes.
  Three light tokens had to be darkened (muted #5f6e84, success #127a53, warning #96600f).
- **F9 fixed (2026-12-25):** `close_financial_period*` trimmed with `current_date` (UTC) while everything else
  uses Africa/Cairo, so `financial-period-renewal.test.mjs` failed between 22:00 and 24:00 UTC.
  `20261225230000_close_financial_period_cairo_today.sql` adds `private.erp_today()` and rewires both close
  functions; `test:db` 167/0 and CI green on aeb0c93. Applied to Test and then to Production
  (backup run 51864426565, migrate run 51864843161); live check: `erp_today()` = 2026-12-26 while UTC = 2026-12-25.
- **Both `*-migrate.yml` workflows applied SQL with psql and never wrote the ledger.** Fixed 2026-12-25:
  `supabase/tools/record_migration_ledger.sql` is called after each file (14-digit stamp check, idempotent insert).
  `supabase/tools/backfill_migration_ledger.sql` backfilled 4 verified rows on Production only.
- **The ledger is structurally divergent from the repo** (renumbered history): Production 453 rows, 186 matching
  repo stamps, 267 stamps absent from the repo; Test 455 rows, 49 matching. Never judge "what is applied" from the
  ledger - use `pg_proc`/`information_schema`/`pg_trigger`. A full reconciliation needs a separate decision.

## Production rollout of the UI pass (2026-12-25)
- `production-deploy.yml` run 51866451469 deployed a409ac7; live assets `index-B3VRGaxR.js` / `index-DVAXrueo.css`.
- Live acceptance: 387 amount+currency pairs across 7 pages x 3 viewports, 0 split; sales register KPIs 155/155/0
  (matches `documents`) in ~11s; `--erp-muted` computed `#5f6e84`; `.currency-suffix` floor 11px.
- The entry chunk (`index-*.js`) carries no page code (pages are lazy chunks), so verify built strings by scanning
  every chunk the page loaded (`performance.getEntriesByType("resource")`), not just the entry asset.

## Migration reconciliation (2026-12-25)
- `npm run report:migration-drift` (`scripts/migration-drift-report.mjs`, needs `pg`: `npm install --no-save pg`)
  classifies each migration as applied/absent/partial/unverifiable from live catalog objects. **`absent` is not proof**:
  later migrations drop and recreate objects, so 18 of Production's 26 flagged items were superseded role policies
  (`production_orders_select`, `products_select`, `sales_returns_select`, `cost_centers_select` already cover
  quality/reports) or renamed `private.*_impl` functions.
- Real gaps closed: `20261224090000` notes guard (missing on both envs), `20261208140000` register sort index,
  `20261224162000` notes RPCs (missing on Test only - the UI silently fell back and dropped the invoice header note).
- `test-migrate.yml` has a concurrency group that cancels the in-flight run: queue migrations one at a time with a gap.
- Placeholder notes (`Direct sales invoice` etc.) were never persisted in either environment, so no data cleanup.
