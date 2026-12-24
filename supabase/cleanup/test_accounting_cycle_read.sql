-- Entry point for .github/workflows/test-sql-read.yml (read-only, Test only).
-- The workflow only accepts files directly under supabase/cleanup/ and rejects
-- write statements; the audit itself lives in supabase/audit/ so both psql and
-- the workflow can share one definition.
\i supabase/audit/accounting_cycle_checks.sql
