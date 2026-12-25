# MS Factory ERP — project memory

## Repo shape
React 19 + Vite SPA (`src/`), Supabase/Postgres backend (`supabase/migrations/`, 479 files),
manual `?page=` routing in `src/App.tsx`, no state library. Branch rule: work on `main` only,
never open PRs/branches.

## Test-data surgery (how changes reach the Test DB)
- Read-only access to Test **does** work locally via `$TEST_DATABASE_URL`
  (user `postgres.zscquwqjcjd…` = project `zscquwqjcjdzswbwzvsc`); wrap queries in
  `begin read only` (no `psql` needed — install `pg` in `/tmp`, not the repo).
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
- `npm run test:db` = replay of every migration on PGlite + 152 tests, ~4 min (measured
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
- **Environment swap (owner-approved, in progress):** target mapping is Production=`zscquw…`
  (key `Ju3…`), Test=`kgnuc…` (key `eF8…`). Phase 1 (security fix) and phase 2 (repo-wide
  ref/key swap in 14 workflows + 3 scripts + docs, `docs/ENVIRONMENT_SWAP_2026-12-24.md`)
  are committed locally. Still pending: GitHub secret swap, Supabase dashboard, Worker deploy.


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
