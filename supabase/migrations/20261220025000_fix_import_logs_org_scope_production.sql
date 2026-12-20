-- Forward-only Production parity repair.
-- Bind import_logs policies to the row's declared organization, not a tautology
-- on the inner branches row. This changes policies only; no rows are modified.
begin;

-- Qualify the outer organization_id explicitly. Without this qualification,
-- organization_id inside the EXISTS subquery can bind to branches.organization_id
-- and become a tautology, allowing a row to claim a different organization.
DROP POLICY IF EXISTS import_logs_insert ON public.import_logs;
CREATE POLICY import_logs_insert ON public.import_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND branch_id IS NOT NULL
    AND private.has_any_permission(
      ARRAY['products.manage', 'sales.create', 'purchases.create', 'treasury.manage', 'parties.manage', 'warehouses.manage'],
      import_logs.branch_id
    )
    AND EXISTS (
      SELECT 1
      FROM public.branches b
      WHERE b.id = import_logs.branch_id
        AND b.organization_id = import_logs.organization_id
    )
  );

-- Keep import-log visibility and deletion scoped to a branch that belongs
-- to the row's declared organization. Branch membership alone is insufficient
-- if a malformed row carries a different organization_id.
DROP POLICY IF EXISTS import_logs_select ON public.import_logs;
CREATE POLICY import_logs_select ON public.import_logs
  FOR SELECT TO authenticated
  USING (
    branch_id IN (
      SELECT uba.branch_id
      FROM public.user_branch_access uba
      WHERE uba.user_id = (SELECT auth.uid())
        AND private.has_any_permission(
          ARRAY['settings.view', 'settings.manage'],
          uba.branch_id
        )
    )
    AND EXISTS (
      SELECT 1
      FROM public.branches b
      WHERE b.id = import_logs.branch_id
        AND b.organization_id = import_logs.organization_id
    )
  );

DROP POLICY IF EXISTS import_logs_delete ON public.import_logs;
CREATE POLICY import_logs_delete ON public.import_logs
  FOR DELETE TO authenticated
  USING (
    branch_id IN (
      SELECT uba.branch_id
      FROM public.user_branch_access uba
      WHERE uba.user_id = (SELECT auth.uid())
        AND private.has_permission('settings.manage', uba.branch_id)
    )
    AND EXISTS (
      SELECT 1
      FROM public.branches b
      WHERE b.id = import_logs.branch_id
        AND b.organization_id = import_logs.organization_id
    )
  );


commit;
