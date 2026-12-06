-- Cover foreign-key lookups introduced by payroll accounting and disbursement workflows.
create index if not exists hr_attendance_penalty_policies_created_by_idx
  on public.hr_attendance_penalty_policies(created_by);
create index if not exists hr_attendance_penalty_policies_organization_idx
  on public.hr_attendance_penalty_policies(organization_id);

create index if not exists hr_payroll_disbursements_approved_by_idx
  on public.hr_payroll_disbursements(approved_by);
create index if not exists hr_payroll_disbursements_bank_account_idx
  on public.hr_payroll_disbursements(bank_account_id);
create index if not exists hr_payroll_disbursements_cash_box_idx
  on public.hr_payroll_disbursements(cash_box_id);
create index if not exists hr_payroll_disbursements_created_by_idx
  on public.hr_payroll_disbursements(created_by);
create index if not exists hr_payroll_disbursements_currency_idx
  on public.hr_payroll_disbursements(currency_code);
create index if not exists hr_payroll_disbursements_organization_idx
  on public.hr_payroll_disbursements(organization_id);

create index if not exists hr_payroll_journals_currency_idx
  on public.hr_payroll_journals(currency_code);
create index if not exists hr_payroll_journals_organization_idx
  on public.hr_payroll_journals(organization_id);

create index if not exists hr_payroll_periods_attendance_policy_idx
  on public.hr_payroll_periods(attendance_policy_id);
