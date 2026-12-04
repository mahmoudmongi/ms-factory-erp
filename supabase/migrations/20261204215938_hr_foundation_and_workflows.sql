-- MS Factory HR foundation: branch-scoped people, attendance, leave, advances and payroll preparation.
create table public.hr_departments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  code text not null,
  name_ar text not null,
  name_en text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(branch_id, code)
);

create table public.hr_positions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  department_id uuid references public.hr_departments(id),
  code text not null,
  name_ar text not null,
  name_en text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(branch_id, code)
);

create table public.hr_shifts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  code text not null,
  name_ar text not null,
  name_en text not null,
  start_time time not null,
  end_time time not null,
  break_minutes integer not null default 0 check (break_minutes between 0 and 600),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(branch_id, code),
  check (start_time <> end_time)
);

create table public.hr_employees (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  employee_number text not null,
  full_name_ar text not null,
  full_name_en text,
  phone text,
  email text,
  department_id uuid references public.hr_departments(id),
  position_id uuid references public.hr_positions(id),
  shift_id uuid references public.hr_shifts(id),
  hire_date date not null,
  termination_date date,
  employment_status text not null default 'active' check (employment_status in ('active','on_leave','suspended','terminated')),
  employment_type text not null default 'full_time' check (employment_type in ('full_time','part_time','temporary','daily')),
  monthly_salary numeric(20,4) not null default 0 check (monthly_salary >= 0),
  currency_code char(3) not null references public.currencies(code),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(branch_id, employee_number),
  check (termination_date is null or termination_date >= hire_date)
);

create table public.hr_attendance (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  employee_id uuid not null references public.hr_employees(id),
  work_date date not null,
  check_in timestamptz,
  check_out timestamptz,
  status text not null default 'present' check (status in ('present','absent','late','half_day','holiday','leave')),
  overtime_minutes integer not null default 0 check (overtime_minutes >= 0),
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(employee_id, work_date),
  check (check_out is null or check_in is not null and check_out > check_in)
);

create table public.hr_leave_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  employee_id uuid not null references public.hr_employees(id),
  leave_type text not null check (leave_type in ('annual','sick','unpaid','emergency','maternity','other')),
  start_date date not null,
  end_date date not null,
  requested_days numeric(8,2) not null check (requested_days > 0),
  reason text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create table public.hr_employee_advances (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  employee_id uuid not null references public.hr_employees(id),
  advance_date date not null default current_date,
  amount numeric(20,4) not null check (amount > 0),
  repaid_amount numeric(20,4) not null default 0 check (repaid_amount >= 0 and repaid_amount <= amount),
  currency_code char(3) not null references public.currencies(code),
  status text not null default 'open' check (status in ('open','settled','cancelled')),
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.hr_advance_repayments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  advance_id uuid not null references public.hr_employee_advances(id),
  repayment_date date not null default current_date,
  amount numeric(20,4) not null check (amount > 0),
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.hr_payroll_periods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  period_code text not null,
  period_start date not null,
  period_end date not null,
  status text not null default 'draft' check (status in ('draft','approved','posted','cancelled')),
  created_by uuid references public.profiles(id),
  approved_by uuid references public.profiles(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique(branch_id, period_code),
  check (period_end >= period_start),
  check (date_trunc('month', period_start::timestamp) = date_trunc('month', period_end::timestamp))
);

create table public.hr_payroll_items (
  id uuid primary key default gen_random_uuid(),
  payroll_period_id uuid not null references public.hr_payroll_periods(id) on delete cascade,
  employee_id uuid not null references public.hr_employees(id),
  base_salary numeric(20,4) not null default 0 check (base_salary >= 0),
  overtime_amount numeric(20,4) not null default 0 check (overtime_amount >= 0),
  bonus_amount numeric(20,4) not null default 0 check (bonus_amount >= 0),
  deduction_amount numeric(20,4) not null default 0 check (deduction_amount >= 0),
  advance_deduction numeric(20,4) not null default 0 check (advance_deduction >= 0),
  net_salary numeric(20,4) generated always as (base_salary + overtime_amount + bonus_amount - deduction_amount - advance_deduction) stored,
  currency_code char(3) not null references public.currencies(code),
  notes text,
  unique(payroll_period_id, employee_id),
  check (base_salary + overtime_amount + bonus_amount >= deduction_amount + advance_deduction)
);

create index hr_employees_branch_status_idx on public.hr_employees(branch_id, employment_status);
create index hr_attendance_branch_date_idx on public.hr_attendance(branch_id, work_date);
create index hr_leave_branch_status_idx on public.hr_leave_requests(branch_id, status, start_date);
create index hr_advances_employee_idx on public.hr_employee_advances(employee_id, status);
create index hr_payroll_period_branch_idx on public.hr_payroll_periods(branch_id, period_start desc);
create index hr_payroll_items_period_idx on public.hr_payroll_items(payroll_period_id);


create or replace function private.validate_hr_branch_scope()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare v_branch_org uuid; v_ref_branch uuid; v_ref_org uuid; v_ref_department uuid;
begin
 if tg_table_name='hr_payroll_items' then
  if not exists(
   select 1 from public.hr_payroll_periods p join public.hr_employees e on e.id=new.employee_id
   where p.id=new.payroll_period_id and p.branch_id=e.branch_id and p.organization_id=e.organization_id
  ) then raise exception 'Payroll item employee and period must belong to the same branch and organization' using errcode='23514'; end if;
  return new;
 end if;
 select b.organization_id into v_branch_org from public.branches b where b.id=new.branch_id;
 if v_branch_org is null or v_branch_org<>new.organization_id then
  raise exception 'HR record organization and branch do not match' using errcode='23514';
 end if;
 if tg_table_name='hr_positions' then
  if new.department_id is not null then
   select d.branch_id,d.organization_id into v_ref_branch,v_ref_org from public.hr_departments d where d.id=new.department_id;
   if v_ref_branch is distinct from new.branch_id or v_ref_org is distinct from new.organization_id then raise exception 'Position department must belong to the same branch' using errcode='23514'; end if;
  end if;
 elsif tg_table_name='hr_employees' then
  if new.department_id is not null and not exists(select 1 from public.hr_departments d where d.id=new.department_id and d.branch_id=new.branch_id and d.organization_id=new.organization_id) then raise exception 'Employee department must belong to the same branch' using errcode='23514'; end if;
  if new.position_id is not null then
   select p.branch_id,p.organization_id,p.department_id into v_ref_branch,v_ref_org,v_ref_department from public.hr_positions p where p.id=new.position_id;
   if v_ref_branch is distinct from new.branch_id or v_ref_org is distinct from new.organization_id then raise exception 'Employee position must belong to the same branch' using errcode='23514'; end if;
   if v_ref_department is not null and new.department_id is distinct from v_ref_department then raise exception 'Employee department must match the position department' using errcode='23514'; end if;
  end if;
  if new.shift_id is not null and not exists(select 1 from public.hr_shifts s where s.id=new.shift_id and s.branch_id=new.branch_id and s.organization_id=new.organization_id) then raise exception 'Employee shift must belong to the same branch' using errcode='23514'; end if;
 elsif tg_table_name in ('hr_attendance','hr_leave_requests','hr_employee_advances') then
  if not exists(select 1 from public.hr_employees e where e.id=new.employee_id and e.branch_id=new.branch_id and e.organization_id=new.organization_id) then raise exception 'Employee must belong to the same branch and organization' using errcode='23514'; end if;
 elsif tg_table_name='hr_advance_repayments' then
  if not exists(select 1 from public.hr_employee_advances a where a.id=new.advance_id and a.branch_id=new.branch_id and a.organization_id=new.organization_id) then raise exception 'Advance repayment must belong to the same branch and organization' using errcode='23514'; end if;
 elsif tg_table_name='hr_payroll_periods' then
  if exists(select 1 from public.hr_payroll_periods p where p.branch_id=new.branch_id and p.id<>new.id and p.status<>'cancelled' and daterange(p.period_start,p.period_end,'[]') && daterange(new.period_start,new.period_end,'[]')) then raise exception 'Payroll periods cannot overlap in the same branch' using errcode='23514'; end if;
 end if;
 return new;
end;
$function$;

create trigger hr_departments_scope before insert or update on public.hr_departments for each row execute function private.validate_hr_branch_scope();
create trigger hr_positions_scope before insert or update on public.hr_positions for each row execute function private.validate_hr_branch_scope();
create trigger hr_shifts_scope before insert or update on public.hr_shifts for each row execute function private.validate_hr_branch_scope();
create trigger hr_employees_scope before insert or update on public.hr_employees for each row execute function private.validate_hr_branch_scope();
create trigger hr_attendance_scope before insert or update on public.hr_attendance for each row execute function private.validate_hr_branch_scope();
create trigger hr_leave_requests_scope before insert or update on public.hr_leave_requests for each row execute function private.validate_hr_branch_scope();
create trigger hr_employee_advances_scope before insert or update on public.hr_employee_advances for each row execute function private.validate_hr_branch_scope();
create trigger hr_payroll_periods_scope before insert or update on public.hr_payroll_periods for each row execute function private.validate_hr_branch_scope();
create trigger hr_payroll_items_scope before insert or update on public.hr_payroll_items for each row execute function private.validate_hr_branch_scope();

create or replace function private.audit_hr_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare v_org uuid; v_branch uuid; v_entity uuid; v_before jsonb; v_after jsonb; v_period uuid;
begin
 if tg_op='DELETE' then v_entity:=old.id; v_before:=to_jsonb(old); else v_entity:=new.id; v_after:=to_jsonb(new); if tg_op='UPDATE' then v_before:=to_jsonb(old); end if; end if;
 if tg_table_name='hr_payroll_items' then
  v_period:=case when tg_op='DELETE' then old.payroll_period_id else new.payroll_period_id end;
  select p.organization_id,p.branch_id into v_org,v_branch from public.hr_payroll_periods p where p.id=v_period;
 else
  v_org:=case when tg_op='DELETE' then old.organization_id else new.organization_id end;
  v_branch:=case when tg_op='DELETE' then old.branch_id else new.branch_id end;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_org,v_branch,auth.uid(),'hr.'||tg_table_name||'.'||lower(tg_op),tg_table_name,v_entity,v_before,v_after);
 return case when tg_op='DELETE' then old else new end;
end;
$function$;

do $hr_audit$
declare t text;
begin
 foreach t in array array['hr_departments','hr_positions','hr_shifts','hr_employees','hr_attendance','hr_leave_requests','hr_employee_advances','hr_advance_repayments','hr_payroll_periods','hr_payroll_items'] loop
  execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.audit_hr_change()',t||'_audit',t);
 end loop;
end $hr_audit$;

alter table public.hr_departments enable row level security;
alter table public.hr_positions enable row level security;
alter table public.hr_shifts enable row level security;
alter table public.hr_employees enable row level security;
alter table public.hr_attendance enable row level security;
alter table public.hr_leave_requests enable row level security;
alter table public.hr_employee_advances enable row level security;
alter table public.hr_advance_repayments enable row level security;
alter table public.hr_payroll_periods enable row level security;
alter table public.hr_payroll_items enable row level security;

grant select, insert, update on public.hr_departments, public.hr_positions, public.hr_shifts,
 public.hr_employees, public.hr_attendance, public.hr_leave_requests, public.hr_employee_advances, public.hr_advance_repayments,
 public.hr_payroll_periods, public.hr_payroll_items to authenticated;
revoke delete on public.hr_departments, public.hr_positions, public.hr_shifts,
 public.hr_employees, public.hr_attendance, public.hr_leave_requests, public.hr_employee_advances, public.hr_advance_repayments,
 public.hr_payroll_periods, public.hr_payroll_items from authenticated;
-- Status and balance transitions must go through guarded security-definer workflows.
revoke update on public.hr_leave_requests, public.hr_employee_advances, public.hr_advance_repayments,
 public.hr_payroll_periods, public.hr_payroll_items from authenticated;

do $block$
declare t text;
begin
 foreach t in array array['hr_departments','hr_positions','hr_shifts','hr_employees','hr_attendance','hr_leave_requests','hr_employee_advances','hr_advance_repayments','hr_payroll_periods','hr_payroll_items'] loop
  if t='hr_payroll_items' then
   execute 'create policy hr_payroll_items_select on public.hr_payroll_items for select to authenticated using (exists(select 1 from public.hr_payroll_periods p where p.id=payroll_period_id and private.has_any_permission(array[''hr.view'',''hr.manage''],p.branch_id)))';
   execute 'create policy hr_payroll_items_insert on public.hr_payroll_items for insert to authenticated with check (exists(select 1 from public.hr_payroll_periods p where p.id=payroll_period_id and private.has_permission(''hr.manage'',p.branch_id)))';
   execute 'create policy hr_payroll_items_update on public.hr_payroll_items for update to authenticated using (exists(select 1 from public.hr_payroll_periods p where p.id=payroll_period_id and private.has_permission(''hr.manage'',p.branch_id))) with check (exists(select 1 from public.hr_payroll_periods p where p.id=payroll_period_id and private.has_permission(''hr.manage'',p.branch_id)))';
  else
   execute format('create policy %I on public.%I for select to authenticated using (private.has_any_permission(array[''hr.view'',''hr.manage''], branch_id))', t||'_select', t);
   execute format('create policy %I on public.%I for insert to authenticated with check (private.has_permission(''hr.manage'', branch_id))', t||'_insert', t);
   execute format('create policy %I on public.%I for update to authenticated using (private.has_permission(''hr.manage'', branch_id)) with check (private.has_permission(''hr.manage'', branch_id))', t||'_update', t);
  end if;
 end loop;
end $block$;

alter table public.user_module_access drop constraint user_module_access_module_code_check;
alter table public.user_module_access add constraint user_module_access_module_code_check
 check (module_code in ('dashboard','sales','purchases','parties','products','warehouses','inventory','production','subcontracting','accounting','treasury','reports','users','settings','hr'));

insert into public.permissions(code, description_ar, description_en) values
 ('hr.view','عرض بيانات الموارد البشرية','View human resources data'),
 ('hr.manage','إدارة الموظفين والحضور والإجازات والسلف والرواتب','Manage employees, attendance, leaves, advances and payroll'),
 ('hr.payroll.post','ترحيل الرواتب محاسبياً','Post payroll to accounting')
on conflict(code) do nothing;

insert into public.roles(code,name_ar,name_en)
values ('hr_manager','مدير الموارد البشرية','HR Manager')
on conflict(code) do nothing;

insert into public.role_permissions(role_id,permission_id)
select r.id,p.id from public.roles r cross join public.permissions p
where r.code='hr_manager' and p.code in ('hr.view','hr.manage')
on conflict do nothing;

insert into public.role_permissions(role_id,permission_id)
select r.id,p.id from public.roles r cross join public.permissions p
where r.code in ('admin','super_admin') and p.code in ('hr.view','hr.manage','hr.payroll.post')
on conflict do nothing;

create or replace function private.get_my_module_access_impl(p_branch_id uuid)
returns table(module_code text, access_level text)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare v_module text; v_level text; v_override text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.is_active) then raise exception 'User is inactive' using errcode='42501'; end if;
 if not exists(select 1 from public.user_branch_access a where a.user_id=auth.uid() and a.branch_id=p_branch_id) then raise exception 'Branch access is not assigned' using errcode='42501'; end if;
 foreach v_module in array array['dashboard','sales','purchases','parties','products','warehouses','inventory','production','subcontracting','accounting','treasury','reports','users','settings','hr'] loop
  v_override:=null;
  select a.access_level into v_override from public.user_module_access a
  where a.user_id=auth.uid() and a.module_code=v_module and (a.branch_id=p_branch_id or a.branch_id is null)
  order by (a.branch_id is not null) desc limit 1;
  if v_override is not null then v_level:=v_override;
  else
   select case when count(*)=0 then 'none'
    when bool_or(pe.code<>v_module||'.view') then 'write' else 'read' end
   into v_level
   from public.user_roles ur join public.role_permissions rp on rp.role_id=ur.role_id
   join public.permissions pe on pe.id=rp.permission_id
   where ur.user_id=auth.uid() and split_part(pe.code,'.',1)=v_module;
  end if;
  if v_level<>'none' then module_code:=v_module; access_level:=v_level; return next; end if;
 end loop;
end;
$function$;

create or replace function public.hr_review_leave(p_request_id uuid, p_decision text, p_review_notes text default null)
returns void
language plpgsql
security definer
set search_path = 'public','private','pg_temp'
as $function$
declare v_leave public.hr_leave_requests%rowtype;
begin
 if p_decision not in ('approved','rejected') then raise exception 'Invalid leave decision' using errcode='22023'; end if;
 select * into v_leave from public.hr_leave_requests where id=p_request_id for update;
 if not found or not private.has_permission('hr.manage',v_leave.branch_id) then raise exception 'You do not have permission to review this leave request' using errcode='42501'; end if;
 if v_leave.status<>'pending' then raise exception 'Only pending leave requests can be reviewed' using errcode='22023'; end if;
 if p_decision='approved' and exists(
  select 1 from public.hr_leave_requests x where x.employee_id=v_leave.employee_id and x.status='approved'
   and x.id<>v_leave.id and daterange(x.start_date,x.end_date,'[]') && daterange(v_leave.start_date,v_leave.end_date,'[]')
 ) then raise exception 'This employee already has an approved leave during the requested period' using errcode='23514'; end if;
 update public.hr_leave_requests set status=p_decision,reviewed_by=auth.uid(),reviewed_at=now(),review_notes=nullif(trim(p_review_notes),'') where id=p_request_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_leave.organization_id,v_leave.branch_id,auth.uid(),'hr.leave.'||p_decision,'hr_leave_requests',p_request_id,jsonb_build_object('employee_id',v_leave.employee_id,'start_date',v_leave.start_date,'end_date',v_leave.end_date));
end;
$function$;

create or replace function public.hr_repay_advance(p_advance_id uuid, p_amount numeric, p_repayment_date date default current_date, p_notes text default null)
returns uuid
language plpgsql
security definer
set search_path = 'public','private','pg_temp'
as $function$
declare v_advance public.hr_employee_advances%rowtype; v_repayment uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_amount is null or p_amount<=0 then raise exception 'Repayment amount must be positive' using errcode='22023'; end if;
 select * into v_advance from public.hr_employee_advances where id=p_advance_id for update;
 if not found or not private.has_permission('hr.manage',v_advance.branch_id) then raise exception 'You do not have permission to record this repayment' using errcode='42501'; end if;
 if v_advance.status<>'open' or v_advance.repaid_amount+p_amount>v_advance.amount then raise exception 'Repayment exceeds the open advance balance' using errcode='23514'; end if;
 insert into public.hr_advance_repayments(organization_id,branch_id,advance_id,repayment_date,amount,notes,created_by)
 values(v_advance.organization_id,v_advance.branch_id,v_advance.id,coalesce(p_repayment_date,current_date),p_amount,nullif(trim(p_notes),''),auth.uid())
 returning id into v_repayment;
 update public.hr_employee_advances set repaid_amount=repaid_amount+p_amount,
  status=case when repaid_amount+p_amount=amount then 'settled' else 'open' end
 where id=p_advance_id;
 return v_repayment;
end;
$function$;

create or replace function public.hr_update_payroll_item(p_item_id uuid, p_overtime_amount numeric, p_bonus_amount numeric, p_deduction_amount numeric, p_advance_deduction numeric)
returns void
language plpgsql
security definer
set search_path = 'public','private','pg_temp'
as $function$
declare v_item public.hr_payroll_items%rowtype; v_branch uuid; v_status text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if least(coalesce(p_overtime_amount,-1),coalesce(p_bonus_amount,-1),coalesce(p_deduction_amount,-1),coalesce(p_advance_deduction,-1))<0 then raise exception 'Payroll adjustments cannot be negative' using errcode='22023'; end if;
 select i.* into v_item from public.hr_payroll_items i where i.id=p_item_id for update;
 if not found then raise exception 'Payroll item not found' using errcode='P0002'; end if;
 select p.branch_id,p.status into v_branch,v_status from public.hr_payroll_periods p where p.id=v_item.payroll_period_id for update;
 if not private.has_permission('hr.manage',v_branch) then raise exception 'You do not have permission to edit payroll' using errcode='42501'; end if;
 if v_status<>'draft' then raise exception 'Only draft payroll items can be adjusted' using errcode='22023'; end if;
 if v_item.base_salary+p_overtime_amount+p_bonus_amount<p_deduction_amount+p_advance_deduction then raise exception 'Payroll deductions exceed gross earnings' using errcode='23514'; end if;
 update public.hr_payroll_items set overtime_amount=p_overtime_amount,bonus_amount=p_bonus_amount,deduction_amount=p_deduction_amount,advance_deduction=p_advance_deduction where id=p_item_id;
end;
$function$;

create or replace function public.hr_create_payroll_draft(p_period_id uuid)
returns uuid
language plpgsql
security definer
set search_path = 'public','private','pg_temp'
as $function$
declare v_period public.hr_payroll_periods%rowtype; v_days integer; v_total_days integer;
begin
 select * into v_period from public.hr_payroll_periods where id=p_period_id for update;
 if not found or not private.has_permission('hr.manage',v_period.branch_id) then raise exception 'You do not have permission to prepare payroll' using errcode='42501'; end if;
 if v_period.status<>'draft' then raise exception 'Only draft payroll periods can be recalculated' using errcode='22023'; end if;
 delete from public.hr_payroll_items where payroll_period_id=p_period_id;
 v_total_days:=extract(day from (date_trunc('month',v_period.period_start::timestamp) + interval '1 month - 1 day'))::integer;
 insert into public.hr_payroll_items(payroll_period_id,employee_id,base_salary,currency_code)
 select v_period.id,e.id,
  round(e.monthly_salary * greatest(0,(v_period.period_end - greatest(v_period.period_start,e.hire_date)+1))::numeric / v_total_days,4),
  e.currency_code
 from public.hr_employees e
 where e.branch_id=v_period.branch_id and e.employment_status in ('active','on_leave')
  and e.hire_date<=v_period.period_end
  and (e.termination_date is null or e.termination_date>=v_period.period_start);
 if not exists(select 1 from public.hr_payroll_items where payroll_period_id=p_period_id) then raise exception 'No eligible employees were found for this payroll period' using errcode='22023'; end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_period.organization_id,v_period.branch_id,auth.uid(),'hr.payroll.calculated','hr_payroll_periods',p_period_id,jsonb_build_object('period_code',v_period.period_code,'employees',(select count(*) from public.hr_payroll_items where payroll_period_id=p_period_id)));
 return p_period_id;
end;
$function$;

create or replace function public.hr_approve_payroll(p_period_id uuid)
returns void
language plpgsql
security definer
set search_path = 'public','private','pg_temp'
as $function$
declare v_period public.hr_payroll_periods%rowtype;
begin
 select * into v_period from public.hr_payroll_periods where id=p_period_id for update;
 if not found or not private.has_permission('hr.manage',v_period.branch_id) then raise exception 'You do not have permission to approve payroll' using errcode='42501'; end if;
 if v_period.status<>'draft' or not exists(select 1 from public.hr_payroll_items where payroll_period_id=p_period_id) then raise exception 'Payroll must be calculated before approval' using errcode='22023'; end if;
 update public.hr_payroll_periods set status='approved',approved_by=auth.uid(),approved_at=now() where id=p_period_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_period.organization_id,v_period.branch_id,auth.uid(),'hr.payroll.approved','hr_payroll_periods',p_period_id,jsonb_build_object('period_code',v_period.period_code));
end;
$function$;

revoke all on function public.hr_review_leave(uuid,text,text) from public,anon;
revoke all on function public.hr_repay_advance(uuid,numeric,date,text) from public,anon;
revoke all on function public.hr_update_payroll_item(uuid,numeric,numeric,numeric,numeric) from public,anon;
revoke all on function public.hr_create_payroll_draft(uuid) from public,anon;
revoke all on function public.hr_approve_payroll(uuid) from public,anon;
grant execute on function public.hr_review_leave(uuid,text,text) to authenticated;
grant execute on function public.hr_repay_advance(uuid,numeric,date,text) to authenticated;
grant execute on function public.hr_update_payroll_item(uuid,numeric,numeric,numeric,numeric) to authenticated;
grant execute on function public.hr_create_payroll_draft(uuid) to authenticated;
grant execute on function public.hr_approve_payroll(uuid) to authenticated;
