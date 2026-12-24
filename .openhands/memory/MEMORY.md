# MS Factory ERP — project memory

## Repo shape
React 19 + Vite SPA (`src/`), Supabase/Postgres backend (`supabase/migrations/`, 482 files),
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
- `npm run test:db` = replay of every migration on PGlite + 154 tests, ~10–12 min, writes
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
