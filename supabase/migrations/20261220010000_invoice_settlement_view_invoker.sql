-- Keep the existing invoice settlement calculation, but evaluate it with
-- the caller's privileges so underlying table RLS policies are enforced.
-- This is intentionally a metadata-only security change: no financial data
-- or document rows are modified.
ALTER VIEW public.invoice_settlement_status
  SET (security_invoker = true, security_barrier = true);
