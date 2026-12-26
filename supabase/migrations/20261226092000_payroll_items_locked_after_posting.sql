-- Security review 2026-12-26 (P1-4): private.hr_update_payroll_item_impl refuses
-- to touch a non-draft period, but the table policies did not, so a signed-in
-- user with hr.manage could PATCH hr_payroll_items (or flip the period status
-- back to draft) straight through PostgREST and change net pay after the
-- payroll journal was posted. Align the policies with the implementation.
begin;

drop policy if exists hr_payroll_items_insert on public.hr_payroll_items;
create policy hr_payroll_items_insert on public.hr_payroll_items
  for insert to authenticated
  with check (
    exists (
      select 1 from public.hr_payroll_periods p
       where p.id = hr_payroll_items.payroll_period_id
         and p.status = 'draft'
         and private.has_permission('hr.manage', p.branch_id)
    )
  );

drop policy if exists hr_payroll_items_update on public.hr_payroll_items;
create policy hr_payroll_items_update on public.hr_payroll_items
  for update to authenticated
  using (
    exists (
      select 1 from public.hr_payroll_periods p
       where p.id = hr_payroll_items.payroll_period_id
         and p.status = 'draft'
         and private.has_permission('hr.manage', p.branch_id)
    )
  )
  with check (
    exists (
      select 1 from public.hr_payroll_periods p
       where p.id = hr_payroll_items.payroll_period_id
         and p.status = 'draft'
         and private.has_permission('hr.manage', p.branch_id)
    )
  );

-- A period may only be edited directly while it is a draft: approve and post go
-- through hr_approve_payroll / hr_post_payroll (SECURITY DEFINER, RLS-free), so
-- the status can never be walked back by a direct client update.
drop policy if exists hr_payroll_periods_update on public.hr_payroll_periods;
create policy hr_payroll_periods_update on public.hr_payroll_periods
  for update to authenticated
  using (status = 'draft' and private.has_permission('hr.manage', branch_id))
  with check (status = 'draft' and private.has_permission('hr.manage', branch_id));

commit;
