# MS Factory ERP — project memory

## Repo shape
React 19 + Vite SPA (`src/`), Supabase/Postgres backend (`supabase/migrations/`, 478 files),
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
- `npm run test:db` = replay of every migration on PGlite + 152 tests, ~10–12 min, writes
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

## Audit findings on Test (2026-12-24)
- Stock quantities tie to Manager's report exactly (22 items, 4,422.03 total); no negative balances.
- **All 155 posted sales invoices have ZERO `document_lines`** — the AR amounts live only in the SI-JV
  journals (3,091,569.00 on 1200). `party_balances` and `dashboard_invoice_outstanding` sum
  `document_lines`, so every sales invoice contributes 0: customer statements, aging, credit limits and
  per-invoice outstanding are wrong. Purchase invoices do have lines (151 lines, 2,489,727.72).
- 97 purchase-invoice journals and 155 sales-invoice journals carry 1200/2100 lines with `party_id`
  NULL, so per-party GL tracking is incomplete even though the control totals tie.
- AP control ties: suppliers −16,027.52 + subcontractor −54,676.20 = GL 2100 −70,703.72.
- 9 purchase-return and 11 sales-return lines have `stock_movement_id` NULL (imported that way).
- Manager's own stock summary (`Book1.xlsx`) puts اكسفورد 51 / بنجالين 5 / قماش بسكوتة 2.2 in the
  «إشعارات مدينة» column and only 170 units in «شطب المخزون»; the ERP currently has all 228.2 as
  `stock_write_off` per the owner's instruction, so it disagrees with Manager on those 58.2 units.
