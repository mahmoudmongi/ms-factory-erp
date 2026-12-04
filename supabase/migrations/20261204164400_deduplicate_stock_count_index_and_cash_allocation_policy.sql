-- Remove redundant performance objects without changing effective access.
-- The unique constraint already owns stock_counts_branch_id_count_number_key.
-- The remaining SELECT policy is a strict permission superset of the dropped policy.

drop index if exists public.stock_counts_branch_number_uq;

drop policy if exists cash_allocations_select on public.cash_document_allocations;
