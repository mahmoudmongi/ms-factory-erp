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
- `MGR-ADJ-MANAGER-FINAL` (journal id 06fccdfd-…) forced every P&L/stock account to Manager's
  figures; its line «تخفيض خسائر فروق الجرد إلى 1,029.04» (credit 7,187.52) means **6400 must stay
  at 1,029.04**. Never credit 6400 again for a reclassification — move the counterpart to 3900
  «معلق» (suspense) instead, otherwise net profit drifts above Manager's 570,908.49.
- Stock-count imports created `purchase_return` movements with `purchase_return_id is null` and
  journals debiting 6400. Genuine write-offs were relabelled `stock_write_off`
  (labels in `src/lib/labels.ts` + `ReportsPage.movementLabel`); genuine supplier returns were
  reclassified with `JV-PRET-MGR-20261224` (debit 2100 per supplier / credit 6400) plus
  `JV-PRET-MGR-20261224-FIX` (debit 6400 / credit 3900).
- A write-off (`stock_write_off`) never moves goods into the SCR scrap warehouse; it just exits the
  source warehouse and charges 6400. Moving to SCR would need a transfer pair and would break the
  Manager stock total (4,422.03).
- `party_balances()` needs `auth.uid()`; in repair SQL compute 1200/2100 balances directly from
  `journal_lines`.
- `purchase_invoices` has **no** `party_id`; the supplier lives on `documents.party_id`, and lines
  live in `document_lines` (there is no `purchase_invoice_lines`).
- `financial_periods` column is `period_code`, not `period_name`; `min(uuid)` does not exist — use a
  scalar subquery.
