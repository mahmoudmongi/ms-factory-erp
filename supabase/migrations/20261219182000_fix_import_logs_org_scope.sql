-- Fix the import_logs branch/organization policy qualification.
-- The earlier policy used an unqualified organization_id inside the EXISTS
-- subquery; PostgreSQL resolved both sides to branches.organization_id,
-- making that comparison tautological. Fully qualify the outer row.
drop policy if exists import_logs_insert on public.import_logs;
create policy import_logs_insert on public.import_logs
  for insert to authenticated
  with check (
    import_logs.user_id = (select auth.uid())
    and import_logs.branch_id is not null
    and private.has_any_permission(
      array['products.manage', 'sales.create', 'purchases.create', 'treasury.manage', 'parties.manage', 'warehouses.manage'],
      import_logs.branch_id
    )
    and exists (
      select 1
      from public.branches b
      where b.id = import_logs.branch_id
        and b.organization_id = import_logs.organization_id
    )
  );

drop policy if exists import_logs_select on public.import_logs;
create policy import_logs_select on public.import_logs
  for select to authenticated
  using (
    import_logs.branch_id in (
      select uba.branch_id
      from public.user_branch_access uba
      where uba.user_id = (select auth.uid())
        and private.has_any_permission(array['settings.view', 'settings.manage'], uba.branch_id)
    )
    and exists (
      select 1
      from public.branches b
      where b.id = import_logs.branch_id
        and b.organization_id = import_logs.organization_id
    )
  );

drop policy if exists import_logs_delete on public.import_logs;
create policy import_logs_delete on public.import_logs
  for delete to authenticated
  using (
    import_logs.branch_id in (
      select uba.branch_id
      from public.user_branch_access uba
      where uba.user_id = (select auth.uid())
        and private.has_permission('settings.manage', uba.branch_id)
    )
    and exists (
      select 1
      from public.branches b
      where b.id = import_logs.branch_id
        and b.organization_id = import_logs.organization_id
    )
  );
