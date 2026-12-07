-- Versioned budgets, annual close and independent approval authority.
alter table public.financial_budgets
 add column if not exists version_number integer not null default 1,
 add column if not exists revision_of uuid references public.financial_budgets(id) on delete restrict,
 add column if not exists superseded_by uuid references public.financial_budgets(id) on delete restrict,
 add column if not exists superseded_at timestamptz,
 add column if not exists closed_by uuid references auth.users(id) on delete set null,
 add column if not exists closed_at timestamptz;
alter table public.financial_budgets drop constraint if exists financial_budgets_branch_id_budget_code_key;
alter table public.financial_budgets drop constraint if exists financial_budgets_status_check;
alter table public.financial_budgets add constraint financial_budgets_status_check
 check(status in('draft','approved','closed','superseded'));
alter table public.financial_budgets add constraint financial_budgets_version_positive check(version_number>0);
alter table public.financial_budgets add constraint financial_budgets_branch_code_version_uq unique(branch_id,budget_code,version_number);
create unique index if not exists financial_budgets_one_approved_version_uq
 on public.financial_budgets(branch_id,budget_code) where status='approved';
create unique index if not exists financial_budgets_one_draft_revision_uq
 on public.financial_budgets(revision_of) where revision_of is not null and status='draft';
create index if not exists financial_budgets_revision_chain_idx
 on public.financial_budgets(branch_id,budget_code,version_number desc);

insert into public.permissions(code,description_ar,description_en) values
 ('accounting.budget.manage','إنشاء وتعديل مسودات الموازنات ومراجعاتها','Create and edit draft budgets and revisions'),
 ('accounting.budget.approve','اعتماد الموازنات ومراجعاتها','Approve budgets and revisions'),
 ('accounting.budget.close','إقفال الموازنات بعد انتهاء فترتها','Close budgets after their period ends')
on conflict(code) do update set description_ar=excluded.description_ar,description_en=excluded.description_en;
insert into public.role_permissions(role_id,permission_id)
select r.id,p.id from public.roles r cross join public.permissions p
where (r.code in('accountant','admin','super_admin') and p.code='accounting.budget.manage')
 or (r.code in('admin','super_admin') and p.code in('accounting.budget.approve','accounting.budget.close'))
on conflict do nothing;

CREATE OR REPLACE FUNCTION public.create_financial_budget(p_organization_id uuid, p_branch_id uuid, p_budget_code text, p_name_ar text, p_name_en text, p_start_date date, p_end_date date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 if not private.has_permission('accounting.budget.manage',p_branch_id) then raise exception 'You do not have permission to manage budgets' using errcode='42501';end if;
 if not exists(select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id and b.is_active) then raise exception 'Branch does not belong to organization or is inactive' using errcode='22023';end if;
 if nullif(trim(p_budget_code),'') is null or nullif(trim(p_name_ar),'') is null or nullif(trim(p_name_en),'') is null
 or p_start_date is null or p_end_date<p_start_date
 or p_start_date<>date_trunc('month',p_start_date)::date
 or p_end_date<>(date_trunc('month',p_end_date)+interval '1 month - 1 day')::date then
  raise exception 'Budget must cover complete calendar months and valid dates' using errcode='23514';end if;
 insert into public.financial_budgets(organization_id,branch_id,budget_code,name_ar,name_en,start_date,end_date,created_by)
 values(p_organization_id,p_branch_id,upper(trim(p_budget_code)),trim(p_name_ar),trim(p_name_en),p_start_date,p_end_date,auth.uid())
 returning id into v_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,p_branch_id,auth.uid(),'financial_budget.created','financial_budgets',v_id,
 jsonb_build_object('budget_code',upper(trim(p_budget_code)),'start_date',p_start_date,'end_date',p_end_date));
 return v_id;
end $function$
;

CREATE OR REPLACE FUNCTION public.save_financial_budget_line(p_budget_id uuid, p_account_id uuid, p_cost_center_id uuid, p_month_start date, p_budget_amount numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_budget public.financial_budgets%rowtype;v_account public.chart_of_accounts%rowtype;v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 select * into v_budget from public.financial_budgets where id=p_budget_id for update;
 if not found then raise exception 'Budget not found' using errcode='P0002';end if;
 if not private.has_permission('accounting.budget.manage',v_budget.branch_id) then raise exception 'You do not have permission to edit budgets' using errcode='42501';end if;
 if v_budget.status<>'draft' then raise exception 'Only draft budgets can be edited' using errcode='22023';end if;
 if p_month_start is null or p_month_start<>date_trunc('month',p_month_start)::date
 or p_month_start<v_budget.start_date or (p_month_start+interval '1 month - 1 day')::date>v_budget.end_date
 or p_budget_amount is null or p_budget_amount<=0 then raise exception 'Budget line month or amount is invalid' using errcode='23514';end if;
 select * into v_account from public.chart_of_accounts where id=p_account_id and organization_id=v_budget.organization_id and is_active and allow_posting
 and account_type in('expense','cost_of_sales','revenue');
 if not found then raise exception 'Budget account must be an active posting revenue or expense account' using errcode='23514';end if;
 if p_cost_center_id is not null and not exists(select 1 from public.cost_centers cc where cc.id=p_cost_center_id and cc.organization_id=v_budget.organization_id and cc.branch_id=v_budget.branch_id and cc.is_active) then
  raise exception 'Cost center is inactive or belongs to another branch' using errcode='23514';end if;
 if p_cost_center_id is null then
  insert into public.financial_budget_lines(budget_id,organization_id,branch_id,account_id,cost_center_id,month_start,budget_amount,created_by)
  values(p_budget_id,v_budget.organization_id,v_budget.branch_id,p_account_id,null,p_month_start,round(p_budget_amount,2),auth.uid())
  on conflict(budget_id,account_id,month_start) where cost_center_id is null
  do update set budget_amount=excluded.budget_amount returning id into v_id;
 else
  insert into public.financial_budget_lines(budget_id,organization_id,branch_id,account_id,cost_center_id,month_start,budget_amount,created_by)
  values(p_budget_id,v_budget.organization_id,v_budget.branch_id,p_account_id,p_cost_center_id,p_month_start,round(p_budget_amount,2),auth.uid())
  on conflict(budget_id,account_id,month_start,cost_center_id) where cost_center_id is not null
  do update set budget_amount=excluded.budget_amount returning id into v_id;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_budget.organization_id,v_budget.branch_id,auth.uid(),'financial_budget.line_saved','financial_budget_lines',v_id,
 jsonb_build_object('budget_id',p_budget_id,'account_id',p_account_id,'cost_center_id',p_cost_center_id,'month_start',p_month_start,'budget_amount',round(p_budget_amount,2)));
 return v_id;
end $function$
;

create or replace function public.create_financial_budget_revision(p_budget_id uuid)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $function$
declare v_source public.financial_budgets%rowtype;v_new_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_source from public.financial_budgets where id=p_budget_id for update;
 if not found then raise exception 'Budget not found' using errcode='P0002'; end if;
 if not private.has_permission('accounting.budget.manage',v_source.branch_id) then raise exception 'You do not have permission to create budget revisions' using errcode='42501'; end if;
 if v_source.status<>'approved' then raise exception 'Only the currently approved budget can be revised' using errcode='22023'; end if;
 if exists(select 1 from public.financial_budgets where revision_of=v_source.id and status='draft') then
  raise exception 'A draft revision already exists for this budget' using errcode='23505';
 end if;
 insert into public.financial_budgets(organization_id,branch_id,budget_code,name_ar,name_en,start_date,end_date,status,created_by,version_number,revision_of)
 values(v_source.organization_id,v_source.branch_id,v_source.budget_code,v_source.name_ar,v_source.name_en,
  v_source.start_date,v_source.end_date,'draft',auth.uid(),v_source.version_number+1,v_source.id)
 returning id into v_new_id;
 insert into public.financial_budget_lines(budget_id,organization_id,branch_id,account_id,cost_center_id,month_start,budget_amount,created_by)
 select v_new_id,organization_id,branch_id,account_id,cost_center_id,month_start,budget_amount,auth.uid()
 from public.financial_budget_lines where budget_id=v_source.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_source.organization_id,v_source.branch_id,auth.uid(),'financial_budget.revision_created','financial_budgets',v_new_id,
  jsonb_build_object('source_budget_id',v_source.id,'source_version',v_source.version_number),
  jsonb_build_object('revision_of',v_source.id,'version_number',v_source.version_number+1));
 return v_new_id;
end $function$;

create or replace function public.approve_financial_budget(p_budget_id uuid) returns void
language plpgsql security definer set search_path=public,private,pg_temp as $function$
declare v_budget public.financial_budgets%rowtype;v_parent public.financial_budgets%rowtype;v_count integer;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_budget from public.financial_budgets where id=p_budget_id for update;
 if not found then raise exception 'Budget not found' using errcode='P0002'; end if;
 if not private.has_permission('accounting.budget.approve',v_budget.branch_id) then raise exception 'You do not have permission to approve budgets' using errcode='42501'; end if;
 if v_budget.status<>'draft' then raise exception 'Only draft budgets can be approved' using errcode='22023'; end if;
 select count(*) into v_count from public.financial_budget_lines where budget_id=p_budget_id;
 if v_count=0 then raise exception 'A budget needs at least one monthly line before approval' using errcode='23514'; end if;
 if v_budget.revision_of is not null then
  select * into v_parent from public.financial_budgets where id=v_budget.revision_of for update;
  if not found or v_parent.status<>'approved' or v_parent.branch_id<>v_budget.branch_id
   or v_parent.budget_code<>v_budget.budget_code or v_parent.version_number+1<>v_budget.version_number then
   raise exception 'The source budget is no longer the current approved version' using errcode='22023';
  end if;
  update public.financial_budgets set status='superseded',superseded_by=p_budget_id,superseded_at=now() where id=v_parent.id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_parent.organization_id,v_parent.branch_id,auth.uid(),'financial_budget.superseded','financial_budgets',v_parent.id,
   jsonb_build_object('status','approved'),jsonb_build_object('status','superseded','superseded_by',p_budget_id));
 end if;
 update public.financial_budgets set status='approved',approved_by=auth.uid(),approved_at=now(),superseded_by=null,superseded_at=null
 where id=p_budget_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_budget.organization_id,v_budget.branch_id,auth.uid(),'financial_budget.approved','financial_budgets',p_budget_id,
  jsonb_build_object('status','draft'),jsonb_build_object('status','approved','line_count',v_count,'version_number',v_budget.version_number));
end $function$;

create or replace function public.close_financial_budget(p_budget_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $function$
declare v_budget public.financial_budgets%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_budget from public.financial_budgets where id=p_budget_id for update;
 if not found then raise exception 'Budget not found' using errcode='P0002'; end if;
 if not private.has_permission('accounting.budget.close',v_budget.branch_id) then raise exception 'You do not have permission to close budgets' using errcode='42501'; end if;
 if v_budget.status<>'approved' then raise exception 'Only an approved budget can be closed' using errcode='22023'; end if;
 if v_budget.end_date>current_date then raise exception 'Budget cannot be closed before its period ends' using errcode='22023'; end if;
 if exists(select 1 from public.financial_budgets where revision_of=v_budget.id and status='draft') then
  raise exception 'Resolve the open draft revision before closing this budget' using errcode='22023';
 end if;
 update public.financial_budgets set status='closed',closed_by=auth.uid(),closed_at=now() where id=p_budget_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_budget.organization_id,v_budget.branch_id,auth.uid(),'financial_budget.closed','financial_budgets',p_budget_id,
  jsonb_build_object('status','approved'),jsonb_build_object('status','closed','closed_at',now()));
end $function$;

create or replace function private.get_my_budget_access_impl(p_branch_id uuid)
returns table(can_view boolean,can_manage boolean,can_approve boolean,can_close boolean)
language plpgsql stable security definer set search_path=''
as $function$
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.is_active) then raise exception 'User is inactive' using errcode='42501'; end if;
 if not exists(select 1 from public.user_branch_access a where a.user_id=auth.uid() and a.branch_id=p_branch_id) then raise exception 'Branch access is not assigned' using errcode='42501'; end if;
 return query select
  (private.has_permission('accounting.view',p_branch_id) or private.has_permission('reports.view',p_branch_id)),
  private.has_permission('accounting.budget.manage',p_branch_id),
  private.has_permission('accounting.budget.approve',p_branch_id),
  private.has_permission('accounting.budget.close',p_branch_id);
end;
$function$;
create or replace function public.get_my_budget_access(p_branch_id uuid)
returns table(can_view boolean,can_manage boolean,can_approve boolean,can_close boolean)
language sql stable set search_path='public','private','pg_temp'
as $function$ select * from private.get_my_budget_access_impl($1); $function$;

CREATE OR REPLACE FUNCTION public.financial_budget_vs_actual(p_budget_id uuid)
 RETURNS TABLE(budget_line_id uuid, month_start date, account_id uuid, account_code text, account_name_ar text, account_name_en text, cost_center_id uuid, cost_center_code text, cost_center_name_ar text, cost_center_name_en text, budget_amount numeric, actual_amount numeric, variance numeric, variance_percent numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_budget public.financial_budgets%rowtype;
begin
 select * into v_budget from public.financial_budgets where id=p_budget_id;
 if not found then raise exception 'Budget not found' using errcode='P0002';end if;
 if not private.has_permission('reports.view',v_budget.branch_id) and not private.has_permission('accounting.view',v_budget.branch_id) then
  raise exception 'You do not have permission to view budget actuals' using errcode='42501';end if;
 return query
 select bl.id,bl.month_start,ca.id,ca.account_code,ca.name_ar,ca.name_en,cc.id,cc.code,cc.name_ar,cc.name_en,
 bl.budget_amount,coalesce(a.actual_amount,0)::numeric,
 (coalesce(a.actual_amount,0)-bl.budget_amount)::numeric,
 case when bl.budget_amount=0 then null else round(((coalesce(a.actual_amount,0)-bl.budget_amount)/bl.budget_amount)*100,2) end
 from public.financial_budget_lines bl
 join public.chart_of_accounts ca on ca.id=bl.account_id
 left join public.cost_centers cc on cc.id=bl.cost_center_id
 left join lateral(
  select sum(case when ca.account_type in('expense','cost_of_sales') then jl.debit-jl.credit else jl.credit-jl.debit end) actual_amount
  from public.journal_lines jl join public.journals j on j.id=jl.journal_id
  where jl.account_id=bl.account_id and jl.cost_center_id is not distinct from bl.cost_center_id
   and j.branch_id=bl.branch_id and j.status='posted'
   and j.journal_date>=bl.month_start and j.journal_date<(bl.month_start+interval '1 month')::date
 ) a on true
 where bl.budget_id=p_budget_id
 order by bl.month_start,ca.account_code,cc.code;
end $function$
;

revoke all on function public.create_financial_budget(uuid,uuid,text,text,text,date,date) from public,anon;
revoke all on function public.save_financial_budget_line(uuid,uuid,uuid,date,numeric) from public,anon;
revoke all on function public.approve_financial_budget(uuid) from public,anon;
revoke all on function public.create_financial_budget_revision(uuid) from public,anon;
revoke all on function public.close_financial_budget(uuid) from public,anon;
revoke all on function public.financial_budget_vs_actual(uuid) from public,anon;
revoke all on function public.get_my_budget_access(uuid) from public,anon;
revoke all on function private.get_my_budget_access_impl(uuid) from public,anon;
grant execute on function public.create_financial_budget(uuid,uuid,text,text,text,date,date) to authenticated;
grant execute on function public.save_financial_budget_line(uuid,uuid,uuid,date,numeric) to authenticated;
grant execute on function public.approve_financial_budget(uuid) to authenticated;
grant execute on function public.create_financial_budget_revision(uuid) to authenticated;
grant execute on function public.close_financial_budget(uuid) to authenticated;
grant execute on function public.financial_budget_vs_actual(uuid) to authenticated;
grant execute on function public.get_my_budget_access(uuid) to authenticated;
grant execute on function private.get_my_budget_access_impl(uuid) to authenticated;
