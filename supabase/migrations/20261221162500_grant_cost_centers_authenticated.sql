-- cost_centers was created after the bulk grant in
-- 20261204090158_access_control_and_first_admin_bootstrap.sql, so authenticated
-- never received table privileges for it. RLS policies alone do not grant
-- access: every read and insert through PostgREST failed, which broke the
-- accounting workspace (it loads cost centers in its startup Promise.all) and
-- the "new cost center" action. Grant the same select/insert/update set used
-- for operational tables; delete stays revoked project-wide. RLS still scopes
-- rows by organization/branch.
grant select, insert, update on table public.cost_centers to authenticated;
