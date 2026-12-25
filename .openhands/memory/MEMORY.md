# MS Factory ERP — project memory

## Repo shape
React 19 + Vite SPA (`src/`), Supabase/Postgres backend (`supabase/migrations/`, 491 files),
manual `?page=` routing in `src/App.tsx`, no state library. Branch rule: work on `main` only,
never open PRs/branches.

## Test-data surgery (how changes reach the Test DB)
- No direct DB credentials in the sandbox. Changes run through GitHub workflows:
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
- `npm run test:db` = replay of every migration on PGlite + 156 tests, ~10–12 min, writes
  nothing to QA/Prod. `npm run check:all` = 65 contract checks, ~2 min. `npm run typecheck`.
- `npm run build` runs `check:all` first via `prebuild`.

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

## Detail logs
- Manager reconciliation facts + Test audit findings: `2026-12-24.md`.

## Accounting cycle (2026-12-24)
- Applying migrations to Test: `.github/workflows/test-migrate.yml`, `workflow_dispatch` with
  `migration=<filename>`; it validates the URL targets `zscquwqjcjdzswbwzvsc`. `TEST_DATABASE_URL`
  is **not** injected into the agent shell even when the owner says it exists — probe with
  `[ -n "$TEST_DATABASE_URL" ]` and use the workflow instead.
- `private.edit_posted_sales_invoice_impl` knew only the retired 4110 discount; since 20261223145500
  posts discounts to 6120, reversal+replacement was unbalanced. 20261224140000 detects 4110+6120,
  derives discount as gross-net and refuses tax-bearing invoices. The purchase edit (20261213160000)
  already handled header discount/4910/FIFO; it now also refuses VAT (1210) and freight (2240/6200).
- Cash-flow categories were all `unclassified`; 20261224141000 + 20261224142000 classify every
  posting account (2300/3000/3100 financing, expenses operating, cash excluded). Live: 0 unclassified.
- `supabase/audit/accounting_cycle_checks.sql` = 9 SELECT-only checks (balanced journals, missing
  journals, returns without stock movements, GL-vs-FIFO with 1310 separate, unclassified cash flow,
  overlapping periods, negative stock, returns without journals).
- Live totals after the fixes: assets 841,612.21 = liabilities 76,036.02 + equity 765,576.19; net profit
  570,908.49; stock 4,422.03 / 505,111.93 and 0 negatives; single open period `MGR-2025-2026`.
- WIP 17,606.28 on 1310 = raw materials reserved for external order 29 (never executed); owner says
  exclude it and create a new order — do not touch that balance.
- Returns VAT (H3) deferred: tax is dormant; enabling it changes credit-note totals and needs an
  inclusive/exclusive price decision first.

## Doc baseline + security fix (verified 2026-12-24)
- Test live catalog (read-only): 106 public tables (all RLS), 191 policies, 254 non-trigger
  public functions (250 authenticated-executable), 11 views ALL `security_invoker`,
  0 anon-executable routines, 0 float/double columns, 0 anon table grants.
- **Fixed on Test:** `20261223150000_schema_parity_union` had recreated six views without
  `with (security_invoker=...)`; `CREATE OR REPLACE VIEW` resets reloptions when WITH is
  omitted. Migration `20261224170000_restore_view_security_invoker_and_revoke_anon` restored
  them (11/11) and revoked `anon` from
  `purchase_invoice_additional_cost_for_document`. Applied live; rows unchanged.
  Permanent guard: `tests/db/table-privileges.test.mjs` now fails on any view without
  `security_invoker` or any anon-executable routine.
- **Repo ≠ live:** Test carries `login_rate_limits` + 5 extra functions that no migration in
  `supabase/migrations` owns, and the migration ledger has 445 rows for 480 files. Reconcile
  before promoting the environment; never hand-edit the ledger.
- `.openhands/memory/MEMORY.md` had been overwritten with MS Factory **card** content; restored
  from HEAD on 2026-12-24 (the card copy is preserved in `archive-ms-factory-card-2026-12-22.md`).
- **Environment swap (owner-approved, DONE 2026-12-25):** Production = `MS-Factory-ERP` =
  `zscquw…` (key `Ju3…`) served by Worker `ms-factory-erp`; Test = `MS-Factory-ERP-QA` =
  `kgnuc…` (key `eF8…`) served by `ms-factory-erp-dev`. Both Workers redeployed and verified
  (bundles contain only their own ref). See `docs/ENVIRONMENT_SWAP_2026-12-24.md`.
- **Auth config (2026-12-25):** public signup disabled and `password_min_length=8` on both
  projects; QA `site_url` moved off `localhost:3000` to the dev Worker domain. Applied by
  `supabase-auth-config.yml` (confirm=APPLY_AUTH_CONFIG); state is read by
  `supabase-config-report.yml`. `auth.users` untouched.
- **Production `admin-create-user` is v10 and differs from the repo build** (repo build = what
  QA runs, v8). Never overwrite it without an explicit owner decision; `username-login` matches.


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
