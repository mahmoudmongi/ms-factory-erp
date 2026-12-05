-- Versioned, branch-scoped attendance deduction rules and payroll snapshots.
create table public.hr_attendance_penalty_policies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  version_no integer not null check (version_no > 0),
  effective_from date not null,
  effective_to date,
  salary_day_basis integer not null default 30 check (salary_day_basis in (26,30)),
  workday_minutes integer not null default 480 check (workday_minutes between 60 and 1440),
  time_zone text not null default 'Africa/Cairo',
  late_enabled boolean not null default false,
  late_grace_minutes integer not null default 5 check (late_grace_minutes between 0 and 720),
  late_rounding_minutes integer not null default 15 check (late_rounding_minutes between 1 and 240),
  late_mode text not null default 'hourly' check (late_mode in ('hourly','fixed')),
  late_multiplier numeric(10,4) not null default 1 check (late_multiplier between 0 and 20),
  late_fixed_amount numeric(20,4) not null default 0 check (late_fixed_amount >= 0),
  early_enabled boolean not null default false,
  early_grace_minutes integer not null default 0 check (early_grace_minutes between 0 and 720),
  early_rounding_minutes integer not null default 15 check (early_rounding_minutes between 1 and 240),
  early_mode text not null default 'hourly' check (early_mode in ('hourly','fixed')),
  early_multiplier numeric(10,4) not null default 1 check (early_multiplier between 0 and 20),
  early_fixed_amount numeric(20,4) not null default 0 check (early_fixed_amount >= 0),
  absence_enabled boolean not null default false,
  absence_mode text not null default 'daily' check (absence_mode in ('daily','fixed')),
  absence_multiplier numeric(10,4) not null default 1 check (absence_multiplier between 0 and 20),
  absence_fixed_amount numeric(20,4) not null default 0 check (absence_fixed_amount >= 0),
  half_day_multiplier numeric(10,4) not null default 0.5 check (half_day_multiplier between 0 and 2),
  unpaid_leave_enabled boolean not null default false,
  unpaid_leave_multiplier numeric(10,4) not null default 1 check (unpaid_leave_multiplier between 0 and 20),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(branch_id, version_no),
  check (effective_to is null or effective_to >= effective_from)
);

create index hr_attendance_penalty_policy_effective_idx
  on public.hr_attendance_penalty_policies(branch_id,effective_from desc);

alter table public.hr_attendance_penalty_policies enable row level security;
create policy hr_attendance_penalty_policy_read
  on public.hr_attendance_penalty_policies for select to authenticated
  using (private.has_any_permission(array['hr.view','hr.manage'],branch_id));
grant select on public.hr_attendance_penalty_policies to authenticated;
revoke insert,update,delete on public.hr_attendance_penalty_policies from anon,authenticated;

alter table public.hr_payroll_periods
  add column if not exists attendance_policy_id uuid references public.hr_attendance_penalty_policies(id),
  add column if not exists attendance_policy_snapshot jsonb;

alter table public.hr_payroll_items
  add column if not exists attendance_deduction numeric(20,4) not null default 0 check(attendance_deduction >= 0),
  add column if not exists attendance_breakdown jsonb not null default '{}'::jsonb;

create or replace function public.hr_save_attendance_penalty_policy(
  p_branch_id uuid,
  p_effective_from date,
  p_salary_day_basis integer,
  p_workday_minutes integer,
  p_time_zone text,
  p_late_enabled boolean,
  p_late_grace_minutes integer,
  p_late_rounding_minutes integer,
  p_late_mode text,
  p_late_multiplier numeric,
  p_late_fixed_amount numeric,
  p_early_enabled boolean,
  p_early_grace_minutes integer,
  p_early_rounding_minutes integer,
  p_early_mode text,
  p_early_multiplier numeric,
  p_early_fixed_amount numeric,
  p_absence_enabled boolean,
  p_absence_mode text,
  p_absence_multiplier numeric,
  p_absence_fixed_amount numeric,
  p_half_day_multiplier numeric,
  p_unpaid_leave_enabled boolean,
  p_unpaid_leave_multiplier numeric
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_org uuid;
  v_version integer;
  v_last_date date;
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  select organization_id into v_org from public.branches where id=p_branch_id and is_active;
  if v_org is null or not private.has_permission('hr.manage',p_branch_id) then
    raise exception 'You do not have permission to manage this branch policy' using errcode='42501';
  end if;
  if p_effective_from is null
     or p_salary_day_basis not in (26,30)
     or p_workday_minutes not between 60 and 1440
     or p_late_grace_minutes not between 0 and 720
     or p_late_rounding_minutes not between 1 and 240
     or p_early_grace_minutes not between 0 and 720
     or p_early_rounding_minutes not between 1 and 240
     or p_late_mode not in ('hourly','fixed')
     or p_early_mode not in ('hourly','fixed')
     or p_absence_mode not in ('daily','fixed')
     or least(p_late_multiplier,p_early_multiplier,p_absence_multiplier,p_half_day_multiplier,p_unpaid_leave_multiplier,p_late_fixed_amount,p_early_fixed_amount,p_absence_fixed_amount) < 0
     or greatest(p_late_multiplier,p_early_multiplier,p_absence_multiplier,p_unpaid_leave_multiplier) > 20
     or p_half_day_multiplier > 2 then
    raise exception 'Invalid attendance deduction policy values' using errcode='22023';
  end if;
  if not exists(select 1 from pg_catalog.pg_timezone_names where name=p_time_zone) then
    raise exception 'Unknown time zone' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_branch_id::text,0));
  select max(effective_from),coalesce(max(version_no),0)+1
    into v_last_date,v_version
  from public.hr_attendance_penalty_policies
  where branch_id=p_branch_id;
  if v_last_date is not null and p_effective_from <= v_last_date then
    raise exception 'A new policy version must start after the latest version date (%)',v_last_date
      using errcode='23514';
  end if;
  if exists(
    select 1 from public.hr_payroll_periods
    where branch_id=p_branch_id and status in ('approved','posted')
      and period_end >= p_effective_from
  ) then
    raise exception 'Policy effective date would change an approved or posted payroll period'
      using errcode='23514';
  end if;

  update public.hr_attendance_penalty_policies
  set effective_to=p_effective_from-1
  where branch_id=p_branch_id and effective_to is null
    and effective_from < p_effective_from;

  insert into public.hr_attendance_penalty_policies(
    organization_id,branch_id,version_no,effective_from,salary_day_basis,workday_minutes,time_zone,
    late_enabled,late_grace_minutes,late_rounding_minutes,late_mode,late_multiplier,late_fixed_amount,
    early_enabled,early_grace_minutes,early_rounding_minutes,early_mode,early_multiplier,early_fixed_amount,
    absence_enabled,absence_mode,absence_multiplier,absence_fixed_amount,half_day_multiplier,
    unpaid_leave_enabled,unpaid_leave_multiplier,created_by
  ) values (
    v_org,p_branch_id,v_version,p_effective_from,p_salary_day_basis,p_workday_minutes,p_time_zone,
    coalesce(p_late_enabled,false),p_late_grace_minutes,p_late_rounding_minutes,p_late_mode,p_late_multiplier,p_late_fixed_amount,
    coalesce(p_early_enabled,false),p_early_grace_minutes,p_early_rounding_minutes,p_early_mode,p_early_multiplier,p_early_fixed_amount,
    coalesce(p_absence_enabled,false),p_absence_mode,p_absence_multiplier,p_absence_fixed_amount,p_half_day_multiplier,
    coalesce(p_unpaid_leave_enabled,false),p_unpaid_leave_multiplier,auth.uid()
  ) returning id into v_id;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_org,p_branch_id,auth.uid(),'hr.attendance_policy.created','hr_attendance_penalty_policies',v_id,
    jsonb_build_object('version_no',v_version,'effective_from',p_effective_from,'time_zone',p_time_zone));
  return v_id;
end;
$function$;

revoke all on function public.hr_save_attendance_penalty_policy(uuid,date,integer,integer,text,boolean,integer,integer,text,numeric,numeric,boolean,integer,integer,text,numeric,numeric,boolean,text,numeric,numeric,numeric,boolean,numeric) from public,anon;
grant execute on function public.hr_save_attendance_penalty_policy(uuid,date,integer,integer,text,boolean,integer,integer,text,numeric,numeric,boolean,integer,integer,text,numeric,numeric,boolean,text,numeric,numeric,numeric,boolean,numeric) to authenticated;

create or replace function public.hr_create_payroll_draft(p_period_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_period public.hr_payroll_periods%rowtype;
  v_policy public.hr_attendance_penalty_policies%rowtype;
  v_has_policy boolean := false;
  v_total_days integer;
  v_employee record;
  v_late_count integer;
  v_early_count integer;
  v_late_minutes integer;
  v_early_minutes integer;
  v_absent_days numeric(12,4);
  v_half_days numeric(12,4);
  v_unpaid_days numeric(12,4);
  v_daily numeric(20,8);
  v_hourly numeric(20,8);
  v_late_amount numeric(20,4);
  v_early_amount numeric(20,4);
  v_absence_amount numeric(20,4);
  v_half_amount numeric(20,4);
  v_unpaid_amount numeric(20,4);
  v_attendance_amount numeric(20,4);
  v_gross numeric(20,4);
  v_breakdown jsonb;
begin
  select * into v_period from public.hr_payroll_periods where id=p_period_id for update;
  if not found or not private.has_permission('hr.manage',v_period.branch_id) then
    raise exception 'You do not have permission to prepare payroll' using errcode='42501';
  end if;
  if v_period.status<>'draft' then
    raise exception 'Only draft payroll periods can be recalculated' using errcode='22023';
  end if;

  select * into v_policy
  from public.hr_attendance_penalty_policies
  where branch_id=v_period.branch_id
    and effective_from<=v_period.period_start
    and (effective_to is null or effective_to>=v_period.period_end)
  order by effective_from desc limit 1;
  v_has_policy:=found;

  if not v_has_policy and exists(
    select 1 from public.hr_attendance_penalty_policies
    where branch_id=v_period.branch_id
      and daterange(effective_from,coalesce(effective_to,'infinity'::date),'[]')
        && daterange(v_period.period_start,v_period.period_end,'[]')
  ) then
    raise exception 'A policy version changes inside this payroll period. Start the policy on a payroll period boundary.'
      using errcode='23514';
  end if;

  delete from public.hr_payroll_items where payroll_period_id=p_period_id;
  v_total_days:=extract(day from (date_trunc('month',v_period.period_start::timestamp) + interval '1 month - 1 day'))::integer;

  insert into public.hr_payroll_items(payroll_period_id,employee_id,base_salary,currency_code)
  select v_period.id,e.id,
    round(e.monthly_salary * greatest(0,(v_period.period_end-greatest(v_period.period_start,e.hire_date)+1))::numeric/v_total_days,4),
    e.currency_code
  from public.hr_employees e
  where e.branch_id=v_period.branch_id and e.employment_status in ('active','on_leave')
    and e.hire_date<=v_period.period_end
    and (e.termination_date is null or e.termination_date>=v_period.period_start);

  if not exists(select 1 from public.hr_payroll_items where payroll_period_id=p_period_id) then
    raise exception 'No eligible employees were found for this payroll period' using errcode='22023';
  end if;

  update public.hr_payroll_periods
  set attendance_policy_id=case when v_has_policy then v_policy.id else null end,
      attendance_policy_snapshot=case when v_has_policy then to_jsonb(v_policy) else null end
  where id=p_period_id;

  if v_has_policy then
    for v_employee in
      select i.id as item_id,i.employee_id,i.base_salary,e.monthly_salary,e.shift_id
      from public.hr_payroll_items i
      join public.hr_employees e on e.id=i.employee_id
      where i.payroll_period_id=p_period_id
    loop
      v_daily:=case when v_policy.salary_day_basis=0 then 0 else v_employee.monthly_salary/v_policy.salary_day_basis end;
      v_hourly:=v_daily/(v_policy.workday_minutes::numeric/60);
      v_late_count:=0;v_early_count:=0;v_late_minutes:=0;v_early_minutes:=0;
      v_absent_days:=0;v_half_days:=0;v_unpaid_days:=0;
      v_late_amount:=0;v_early_amount:=0;v_absence_amount:=0;v_half_amount:=0;v_unpaid_amount:=0;

      if v_employee.shift_id is not null then
        select count(*),
          coalesce(sum(ceil(greatest(0,extract(epoch from ((a.check_in at time zone v_policy.time_zone)-(a.work_date+s.start_time)))/60-v_policy.late_grace_minutes)/v_policy.late_rounding_minutes)*v_policy.late_rounding_minutes),0)::integer
        into v_late_count,v_late_minutes
        from public.hr_attendance a join public.hr_shifts s on s.id=v_employee.shift_id
        where a.employee_id=v_employee.employee_id and a.branch_id=v_period.branch_id
          and a.work_date between v_period.period_start and v_period.period_end
          and a.check_in is not null and a.status not in ('absent','holiday','leave')
          and (a.check_in at time zone v_policy.time_zone)>(a.work_date+s.start_time+make_interval(mins=>v_policy.late_grace_minutes));

        select count(*),
          coalesce(sum(ceil(greatest(0,extract(epoch from (((a.check_out at time zone v_policy.time_zone))-
            (a.work_date+s.end_time+case when s.end_time<=s.start_time then interval '1 day' else interval '0 day' end)))/60-v_policy.early_grace_minutes)/v_policy.early_rounding_minutes)*v_policy.early_rounding_minutes),0)::integer
        into v_early_count,v_early_minutes
        from public.hr_attendance a join public.hr_shifts s on s.id=v_employee.shift_id
        where a.employee_id=v_employee.employee_id and a.branch_id=v_period.branch_id
          and a.work_date between v_period.period_start and v_period.period_end
          and a.check_out is not null and a.status not in ('absent','holiday','leave')
          and (a.check_out at time zone v_policy.time_zone)<
            (a.work_date+s.end_time+case when s.end_time<=s.start_time then interval '1 day' else interval '0 day' end-make_interval(mins=>v_policy.early_grace_minutes));
      end if;

      select count(*) into v_absent_days
      from public.hr_attendance a
      where a.employee_id=v_employee.employee_id and a.branch_id=v_period.branch_id
        and a.work_date between v_period.period_start and v_period.period_end and a.status='absent'
        and not exists(select 1 from public.hr_leave_requests l where l.employee_id=a.employee_id
          and l.status='approved' and l.start_date<=a.work_date and l.end_date>=a.work_date);

      select count(*) into v_half_days
      from public.hr_attendance a
      where a.employee_id=v_employee.employee_id and a.branch_id=v_period.branch_id
        and a.work_date between v_period.period_start and v_period.period_end and a.status='half_day';

      select coalesce(sum(l.requested_days *
        (least(l.end_date,v_period.period_end)-greatest(l.start_date,v_period.period_start)+1)::numeric /
        (l.end_date-l.start_date+1)),0)
      into v_unpaid_days
      from public.hr_leave_requests l
      where l.employee_id=v_employee.employee_id and l.branch_id=v_period.branch_id
        and l.status='approved' and l.leave_type='unpaid'
        and daterange(l.start_date,l.end_date,'[]') && daterange(v_period.period_start,v_period.period_end,'[]');

      if v_policy.late_enabled then
        v_late_amount:=case when v_policy.late_mode='fixed'
          then v_late_count*v_policy.late_fixed_amount
          else v_hourly*(v_late_minutes::numeric/60)*v_policy.late_multiplier end;
      end if;
      if v_policy.early_enabled then
        v_early_amount:=case when v_policy.early_mode='fixed'
          then v_early_count*v_policy.early_fixed_amount
          else v_hourly*(v_early_minutes::numeric/60)*v_policy.early_multiplier end;
      end if;
      if v_policy.absence_enabled then
        v_absence_amount:=case when v_policy.absence_mode='fixed'
          then v_absent_days*v_policy.absence_fixed_amount
          else v_daily*v_absent_days*v_policy.absence_multiplier end;
        v_half_amount:=v_daily*v_half_days*v_policy.half_day_multiplier;
      end if;
      if v_policy.unpaid_leave_enabled then
        v_unpaid_amount:=v_daily*v_unpaid_days*v_policy.unpaid_leave_multiplier;
      end if;

      v_attendance_amount:=round(v_late_amount+v_early_amount+v_absence_amount+v_half_amount+v_unpaid_amount,4);
      v_gross:=v_employee.base_salary;
      v_attendance_amount:=least(v_attendance_amount,v_gross);
      v_breakdown:=jsonb_build_object(
        'late_events',v_late_count,'late_minutes',v_late_minutes,'late_amount',round(v_late_amount,4),
        'early_events',v_early_count,'early_minutes',v_early_minutes,'early_amount',round(v_early_amount,4),
        'absence_days',v_absent_days,'absence_amount',round(v_absence_amount,4),
        'half_days',v_half_days,'half_day_amount',round(v_half_amount,4),
        'unpaid_leave_days',round(v_unpaid_days,4),'unpaid_leave_amount',round(v_unpaid_amount,4),
        'deduction_capped',v_attendance_amount < round(v_late_amount+v_early_amount+v_absence_amount+v_half_amount+v_unpaid_amount,4)
      );

      update public.hr_payroll_items
      set attendance_deduction=v_attendance_amount,
          deduction_amount=v_attendance_amount,
          attendance_breakdown=v_breakdown
      where id=v_employee.item_id;
    end loop;
  end if;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_period.organization_id,v_period.branch_id,auth.uid(),'hr.payroll.calculated','hr_payroll_periods',p_period_id,
    jsonb_build_object('period_code',v_period.period_code,'employees',(select count(*) from public.hr_payroll_items where payroll_period_id=p_period_id),
      'policy_id',case when v_has_policy then v_policy.id else null end));
  return p_period_id;
end;
$function$;

create or replace function public.hr_update_payroll_item(
  p_item_id uuid,p_overtime_amount numeric,p_bonus_amount numeric,p_deduction_amount numeric,p_advance_deduction numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_item public.hr_payroll_items%rowtype;
  v_branch uuid;
  v_status text;
  v_total_deduction numeric(20,4);
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if least(coalesce(p_overtime_amount,-1),coalesce(p_bonus_amount,-1),coalesce(p_deduction_amount,-1),coalesce(p_advance_deduction,-1))<0 then
    raise exception 'Payroll adjustments cannot be negative' using errcode='22023';
  end if;
  select * into v_item from public.hr_payroll_items where id=p_item_id for update;
  if not found then raise exception 'Payroll item not found' using errcode='P0002'; end if;
  select p.branch_id,p.status into v_branch,v_status from public.hr_payroll_periods p where p.id=v_item.payroll_period_id for update;
  if not private.has_permission('hr.manage',v_branch) then raise exception 'You do not have permission to edit payroll' using errcode='42501'; end if;
  if v_status<>'draft' then raise exception 'Only draft payroll items can be adjusted' using errcode='22023'; end if;
  v_total_deduction:=coalesce(v_item.attendance_deduction,0)+p_deduction_amount;
  if v_item.base_salary+p_overtime_amount+p_bonus_amount<v_total_deduction+p_advance_deduction then
    raise exception 'Payroll deductions exceed gross earnings' using errcode='23514';
  end if;
  update public.hr_payroll_items
  set overtime_amount=p_overtime_amount,bonus_amount=p_bonus_amount,
      deduction_amount=v_total_deduction,advance_deduction=p_advance_deduction
  where id=p_item_id;
end;
$function$;

revoke all on function public.hr_create_payroll_draft(uuid) from public,anon;
grant execute on function public.hr_create_payroll_draft(uuid) to authenticated;
revoke all on function public.hr_update_payroll_item(uuid,numeric,numeric,numeric,numeric) from public,anon;
grant execute on function public.hr_update_payroll_item(uuid,numeric,numeric,numeric,numeric) to authenticated;

-- Explicitly document that a missing attendance record is not automatically an absence.
comment on table public.hr_attendance_penalty_policies is
'Versioned branch-scoped attendance deduction policy. Payroll stores a JSON snapshot of the policy used.';
comment on column public.hr_payroll_items.attendance_deduction is
'Automatically calculated attendance and leave deduction; manual payroll deduction is the remaining portion of deduction_amount.';
