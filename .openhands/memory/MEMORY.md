# MS Factory ERP — project memory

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
