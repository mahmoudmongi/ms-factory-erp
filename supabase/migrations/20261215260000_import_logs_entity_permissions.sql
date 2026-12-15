-- import_logs insert policy: allow every import-capable module (not only
-- products.manage) while keeping the branch/org scoping from
-- 20261215250000. Reads/deletes stay branch-scoped settings permissions.
-- Reversible: restore the products.manage-only insert policy.

drop policy if exists import_logs_insert on public.import_logs;
create policy import_logs_insert on public.import_logs
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and branch_id is not null
    and private.has_any_permission(
      array['products.manage', 'sales.create', 'purchases.create', 'treasury.manage', 'parties.manage', 'warehouses.manage'],
      branch_id
    )
    and exists (
      select 1 from public.branches b
      where b.id = branch_id and b.organization_id = organization_id
    )
  );
