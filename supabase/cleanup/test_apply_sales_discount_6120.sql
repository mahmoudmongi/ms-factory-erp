-- Test-only: apply the reviewed sales-discount account migration now so new
-- invoices use 6120. The same SQL is committed under supabase/migrations for
-- the normal deployment path.
\i supabase/migrations/20261223145500_sales_discounts_post_to_6120.sql
