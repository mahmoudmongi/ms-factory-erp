-- The invoice register's security-barrier view prevents the planner from using this
-- date-order index for the outer sort. EXPLAIN (ANALYZE, BUFFERS) showed no index use,
-- so remove the write overhead until a safe query shape can exploit it.
drop index if exists public.documents_invoice_register_branch_date_idx;
