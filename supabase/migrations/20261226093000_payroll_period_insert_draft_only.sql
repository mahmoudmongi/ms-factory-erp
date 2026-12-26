-- Security review 2026-12-26 (P1-4, follow-up): the periods INSERT policy only
-- checked the branch permission, so a client could insert a period that already
-- says "posted" and then work around the draft-only item policies. A new period
-- always starts as a draft; approve/post go through the RPCs.
begin;

drop policy if exists hr_payroll_periods_insert on public.hr_payroll_periods;
create policy hr_payroll_periods_insert on public.hr_payroll_periods
  for insert to authenticated
  with check (status = 'draft' and private.has_permission('hr.manage', branch_id));

commit;
