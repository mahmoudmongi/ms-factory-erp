grant usage on schema private to authenticated;

alter function public.hr_approve_payroll(uuid) set schema private;
alter function private.hr_approve_payroll(uuid) rename to hr_approve_payroll_impl;
alter function public.hr_create_payroll_draft(uuid) set schema private;
alter function private.hr_create_payroll_draft(uuid) rename to hr_create_payroll_draft_impl;
alter function public.hr_repay_advance(uuid,numeric,date,text) set schema private;
alter function private.hr_repay_advance(uuid,numeric,date,text) rename to hr_repay_advance_impl;
alter function public.hr_review_leave(uuid,text,text) set schema private;
alter function private.hr_review_leave(uuid,text,text) rename to hr_review_leave_impl;
alter function public.hr_update_payroll_item(uuid,numeric,numeric,numeric,numeric) set schema private;
alter function private.hr_update_payroll_item(uuid,numeric,numeric,numeric,numeric) rename to hr_update_payroll_item_impl;

revoke all on function private.hr_approve_payroll_impl(uuid) from public,anon,authenticated;
revoke all on function private.hr_create_payroll_draft_impl(uuid) from public,anon,authenticated;
revoke all on function private.hr_repay_advance_impl(uuid,numeric,date,text) from public,anon,authenticated;
revoke all on function private.hr_review_leave_impl(uuid,text,text) from public,anon,authenticated;
revoke all on function private.hr_update_payroll_item_impl(uuid,numeric,numeric,numeric,numeric) from public,anon,authenticated;

grant execute on function private.hr_approve_payroll_impl(uuid) to authenticated;
grant execute on function private.hr_create_payroll_draft_impl(uuid) to authenticated;
grant execute on function private.hr_repay_advance_impl(uuid,numeric,date,text) to authenticated;
grant execute on function private.hr_review_leave_impl(uuid,text,text) to authenticated;
grant execute on function private.hr_update_payroll_item_impl(uuid,numeric,numeric,numeric,numeric) to authenticated;

create or replace function public.hr_approve_payroll(p_period_id uuid)
returns void language sql security invoker set search_path=public,private,pg_temp
as $$ select private.hr_approve_payroll_impl(p_period_id); $$;
create or replace function public.hr_create_payroll_draft(p_period_id uuid)
returns uuid language sql security invoker set search_path=public,private,pg_temp
as $$ select private.hr_create_payroll_draft_impl(p_period_id); $$;
create or replace function public.hr_repay_advance(p_advance_id uuid,p_amount numeric,p_repayment_date date,p_notes text)
returns uuid language sql security invoker set search_path=public,private,pg_temp
as $$ select private.hr_repay_advance_impl(p_advance_id,p_amount,p_repayment_date,p_notes); $$;
create or replace function public.hr_review_leave(p_request_id uuid,p_decision text,p_review_notes text)
returns void language sql security invoker set search_path=public,private,pg_temp
as $$ select private.hr_review_leave_impl(p_request_id,p_decision,p_review_notes); $$;
create or replace function public.hr_update_payroll_item(p_item_id uuid,p_overtime_amount numeric,p_bonus_amount numeric,p_deduction_amount numeric,p_advance_deduction numeric)
returns void language sql security invoker set search_path=public,private,pg_temp
as $$ select private.hr_update_payroll_item_impl(p_item_id,p_overtime_amount,p_bonus_amount,p_deduction_amount,p_advance_deduction); $$;

revoke all on function public.hr_approve_payroll(uuid) from public,anon,authenticated;
revoke all on function public.hr_create_payroll_draft(uuid) from public,anon,authenticated;
revoke all on function public.hr_repay_advance(uuid,numeric,date,text) from public,anon,authenticated;
revoke all on function public.hr_review_leave(uuid,text,text) from public,anon,authenticated;
revoke all on function public.hr_update_payroll_item(uuid,numeric,numeric,numeric,numeric) from public,anon,authenticated;
grant execute on function public.hr_approve_payroll(uuid) to authenticated;
grant execute on function public.hr_create_payroll_draft(uuid) to authenticated;
grant execute on function public.hr_repay_advance(uuid,numeric,date,text) to authenticated;
grant execute on function public.hr_review_leave(uuid,text,text) to authenticated;
grant execute on function public.hr_update_payroll_item(uuid,numeric,numeric,numeric,numeric) to authenticated;