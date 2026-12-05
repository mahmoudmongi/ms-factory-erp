do $migration$
declare v_definition text;
begin
  select pg_get_functiondef('public.hr_create_payroll_draft(uuid)'::regprocedure) into v_definition;
  v_definition:=replace(v_definition,'FUNCTION public.hr_create_payroll_draft(','FUNCTION private.hr_create_payroll_draft_impl(');
  if v_definition=pg_get_functiondef('public.hr_create_payroll_draft(uuid)'::regprocedure) then raise exception 'Could not move payroll draft implementation'; end if;
  execute v_definition;

  select pg_get_functiondef('public.hr_save_attendance_penalty_policy(uuid,date,integer,integer,text,boolean,integer,integer,text,numeric,numeric,boolean,integer,integer,text,numeric,numeric,boolean,text,numeric,numeric,numeric,boolean,numeric)'::regprocedure) into v_definition;
  v_definition:=replace(v_definition,'FUNCTION public.hr_save_attendance_penalty_policy(','FUNCTION private.hr_save_attendance_penalty_policy_impl(');
  execute v_definition;

  select pg_get_functiondef('public.hr_update_payroll_item(uuid,numeric,numeric,numeric,numeric)'::regprocedure) into v_definition;
  v_definition:=replace(v_definition,'FUNCTION public.hr_update_payroll_item(','FUNCTION private.hr_update_payroll_item_impl(');
  execute v_definition;
end;
$migration$;

revoke all on function private.hr_create_payroll_draft_impl(uuid) from public,anon;
revoke all on function private.hr_save_attendance_penalty_policy_impl(uuid,date,integer,integer,text,boolean,integer,integer,text,numeric,numeric,boolean,integer,integer,text,numeric,numeric,boolean,text,numeric,numeric,numeric,boolean,numeric) from public,anon;
revoke all on function private.hr_update_payroll_item_impl(uuid,numeric,numeric,numeric,numeric) from public,anon;
grant execute on function private.hr_create_payroll_draft_impl(uuid) to authenticated,service_role;
grant execute on function private.hr_save_attendance_penalty_policy_impl(uuid,date,integer,integer,text,boolean,integer,integer,text,numeric,numeric,boolean,integer,integer,text,numeric,numeric,boolean,text,numeric,numeric,numeric,boolean,numeric) to authenticated,service_role;
grant execute on function private.hr_update_payroll_item_impl(uuid,numeric,numeric,numeric,numeric) to authenticated,service_role;

create or replace function public.hr_create_payroll_draft(p_period_id uuid)
returns uuid language sql security invoker set search_path = 'public','private','pg_temp'
as $function$ select private.hr_create_payroll_draft_impl($1); $function$;

create or replace function public.hr_save_attendance_penalty_policy(
  p_branch_id uuid,p_effective_from date,p_salary_day_basis integer,p_workday_minutes integer,p_time_zone text,
  p_late_enabled boolean,p_late_grace_minutes integer,p_late_rounding_minutes integer,p_late_mode text,p_late_multiplier numeric,p_late_fixed_amount numeric,
  p_early_enabled boolean,p_early_grace_minutes integer,p_early_rounding_minutes integer,p_early_mode text,p_early_multiplier numeric,p_early_fixed_amount numeric,
  p_absence_enabled boolean,p_absence_mode text,p_absence_multiplier numeric,p_absence_fixed_amount numeric,p_half_day_multiplier numeric,
  p_unpaid_leave_enabled boolean,p_unpaid_leave_multiplier numeric
)
returns uuid language sql security invoker set search_path = 'public','private','pg_temp'
as $function$
  select private.hr_save_attendance_penalty_policy_impl(
    $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24
  );
$function$;

create or replace function public.hr_update_payroll_item(
  p_item_id uuid,p_overtime_amount numeric,p_bonus_amount numeric,p_deduction_amount numeric,p_advance_deduction numeric
)
returns void language sql security invoker set search_path = 'public','private','pg_temp'
as $function$ select private.hr_update_payroll_item_impl($1,$2,$3,$4,$5); $function$;

revoke all on function public.hr_create_payroll_draft(uuid) from public,anon;
revoke all on function public.hr_save_attendance_penalty_policy(uuid,date,integer,integer,text,boolean,integer,integer,text,numeric,numeric,boolean,integer,integer,text,numeric,numeric,boolean,text,numeric,numeric,numeric,boolean,numeric) from public,anon;
revoke all on function public.hr_update_payroll_item(uuid,numeric,numeric,numeric,numeric) from public,anon;
grant execute on function public.hr_create_payroll_draft(uuid) to authenticated;
grant execute on function public.hr_save_attendance_penalty_policy(uuid,date,integer,integer,text,boolean,integer,integer,text,numeric,numeric,boolean,integer,integer,text,numeric,numeric,boolean,text,numeric,numeric,numeric,boolean,numeric) to authenticated;
grant execute on function public.hr_update_payroll_item(uuid,numeric,numeric,numeric,numeric) to authenticated;
