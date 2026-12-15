-- Covering indexes for proven hot predicates (no formula/behavior change).
-- Prepared during the 2026-12-15 performance audit; verified by PGlite
-- EXPLAIN evidence in docs/UNIFICATION_AUDIT_TRACKER_2026-12-15.md (DB-F8/F14/F16).
-- Apply on QA only in a low-traffic window (transactional build locks writes
-- briefly; CONCURRENTLY is unavailable inside this repo's migration harness),
-- then confirm plans + pg_stat_user_indexes before retiring any older index.

-- Posting availability checks sum quantity_in-quantity_out per
-- warehouse/product/variant cell (20261213145000_fifo_inventory_costing.sql).
-- Existing stock_movements_balance_idx lacks INCLUDE, forcing heap fetches.
create index if not exists stock_movements_avail_idx
  on public.stock_movements(warehouse_id, product_id, variant_id)
  include (quantity_in, quantity_out, unit_cost);

-- Financial-statement and treasury aggregates sum debit/credit per account
-- over posted journal lines (accounting_financial_statement).
create index if not exists journal_lines_account_cover_idx
  on public.journal_lines(account_id, journal_id)
  include (debit, credit, exchange_rate);

-- Manual-pool settlement queries filter journal_lines by account_code
-- (1200/2100 pools) with party attribution (party_balances / settlement view).
create index if not exists journal_lines_party_pool_idx
  on public.journal_lines(account_code, party_id, journal_id)
  include (debit, credit)
  where party_id is not null;

-- Report/register queries filter documents by branch + type + status + date.
create index if not exists documents_branch_type_status_date_idx
  on public.documents(branch_id, document_type, status, document_date desc, id desc);

-- Settlement/dashboard aggregates sum posted returns per invoice.
create index if not exists sales_returns_invoice_status_idx
  on public.sales_returns(sales_invoice_document_id, status)
  include (total_amount);

create index if not exists purchase_returns_invoice_status_idx
  on public.purchase_returns(purchase_invoice_document_id, status)
  include (total_amount);
