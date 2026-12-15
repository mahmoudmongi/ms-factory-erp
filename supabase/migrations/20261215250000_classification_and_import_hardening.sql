-- Hardening after independent review of 20261215230000/20261215240000:
-- 1. import_logs policies are now branch-scoped (previously any
--    settings.view/manage holder anywhere could read/delete every org's
--    import logs, and any authenticated user could insert rows claiming
--    another org/branch or no owner).
-- 2. The purchase-ready guard also fires when document_id changes (moving
--    a line into a purchase invoice), not only on product_id changes.
-- 3. BOM creation for a product explicitly classified can_manufacture=false
--    is blocked at insert time instead of failing later at order creation.
-- Reversible: restore the previous policies/triggers from 20261215240000
-- and 20261215230000.

drop policy if exists import_logs_insert on public.import_logs;
create policy import_logs_insert on public.import_logs
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and branch_id is not null
    and private.has_permission('products.manage', branch_id)
    and exists (
      select 1 from public.branches b
      where b.id = branch_id and b.organization_id = organization_id
    )
  );

drop policy if exists import_logs_select on public.import_logs;
create policy import_logs_select on public.import_logs
  for select to authenticated
  using (
    branch_id in (
      select uba.branch_id from public.user_branch_access uba
      where uba.user_id = (select auth.uid())
        and private.has_any_permission(array['settings.view', 'settings.manage'], uba.branch_id)
    )
  );

drop policy if exists import_logs_delete on public.import_logs;
create policy import_logs_delete on public.import_logs
  for delete to authenticated
  using (
    branch_id in (
      select uba.branch_id from public.user_branch_access uba
      where uba.user_id = (select auth.uid())
        and private.has_permission('settings.manage', uba.branch_id)
    )
  );

drop trigger if exists trg_guard_product_purchase_ready on public.document_lines;
create trigger trg_guard_product_purchase_ready
  before insert or update of product_id, document_id on public.document_lines
  for each row execute function public.guard_product_purchase_ready();

drop trigger if exists trg_guard_product_manufacture_boms on public.boms;
create trigger trg_guard_product_manufacture_boms
  before insert or update of product_id on public.boms
  for each row execute function public.guard_product_manufacture();
