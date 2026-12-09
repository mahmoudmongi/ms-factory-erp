-- Keep public RPCs invoker-secure; guarded SECURITY DEFINER implementations live in private schema.

create or replace function private.create_financial_budget_impl(
 p_organization_id uuid,p_branch_id uuid,p_budget_code text,p_name_ar text,p_name_en text,p_start_date date,p_end_date date
)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp
as $$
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
end;
$$;

create or replace function private.save_financial_budget_line_impl(
 p_budget_id uuid,p_account_id uuid,p_cost_center_id uuid,p_month_start date,p_budget_amount numeric
)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp
as $$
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
end;
$$;

create or replace function private.approve_financial_budget_impl(p_budget_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp
as $$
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
   or v_parent.budget_code<>v_budget.budget_code or v_parent.version_number>=v_budget.version_number then
   raise exception 'The source budget is no longer the current approved version' using errcode='22023';
  end if;
  update public.financial_budgets set status='superseded',superseded_by=p_budget_id,superseded_at=now() where id=v_parent.id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_parent.organization_id,v_parent.branch_id,auth.uid(),'financial_budget.superseded','financial_budgets',v_parent.id,
   jsonb_build_object('status','approved'),jsonb_build_object('status','superseded','superseded_by',p_budget_id));
 end if;
 update public.financial_budgets set status='approved',approved_by=auth.uid(),approved_at=now(),superseded_by=null,superseded_at=null where id=p_budget_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_budget.organization_id,v_budget.branch_id,auth.uid(),'financial_budget.approved','financial_budgets',p_budget_id,
  jsonb_build_object('status','draft'),jsonb_build_object('status','approved','line_count',v_count,'version_number',v_budget.version_number));
end;
$$;

create or replace function private.create_financial_budget_revision_impl(p_budget_id uuid)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare v_source public.financial_budgets%rowtype;v_new_id uuid;v_next_version integer;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_source from public.financial_budgets where id=p_budget_id for update;
 if not found then raise exception 'Budget not found' using errcode='P0002'; end if;
 if not private.has_permission('accounting.budget.manage',v_source.branch_id) then raise exception 'You do not have permission to create budget revisions' using errcode='42501'; end if;
 if v_source.status<>'approved' then raise exception 'Only the currently approved budget can be revised' using errcode='22023'; end if;
 if exists(select 1 from public.financial_budgets where revision_of=v_source.id and status='draft') then
  raise exception 'A draft revision already exists for this budget' using errcode='23505';
 end if;
 select coalesce(max(version_number),0)+1 into v_next_version from public.financial_budgets where branch_id=v_source.branch_id and budget_code=v_source.budget_code;
 insert into public.financial_budgets(organization_id,branch_id,budget_code,name_ar,name_en,start_date,end_date,status,created_by,version_number,revision_of)
 values(v_source.organization_id,v_source.branch_id,v_source.budget_code,v_source.name_ar,v_source.name_en,
  v_source.start_date,v_source.end_date,'draft',auth.uid(),v_next_version,v_source.id)
 returning id into v_new_id;
 insert into public.financial_budget_lines(budget_id,organization_id,branch_id,account_id,cost_center_id,month_start,budget_amount,created_by)
 select v_new_id,organization_id,branch_id,account_id,cost_center_id,month_start,budget_amount,auth.uid()
 from public.financial_budget_lines where budget_id=v_source.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_source.organization_id,v_source.branch_id,auth.uid(),'financial_budget.revision_created','financial_budgets',v_new_id,
  jsonb_build_object('source_budget_id',v_source.id,'source_version',v_source.version_number),
  jsonb_build_object('revision_of',v_source.id,'version_number',v_next_version));
 return v_new_id;
end;
$$;

create or replace function private.cancel_financial_budget_revision_impl(p_budget_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare v_budget public.financial_budgets%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_budget from public.financial_budgets where id=p_budget_id for update;
 if not found then raise exception 'Budget not found' using errcode='P0002'; end if;
 if not private.has_permission('accounting.budget.manage',v_budget.branch_id) then raise exception 'You do not have permission to cancel budget revisions' using errcode='42501'; end if;
 if v_budget.status<>'draft' or v_budget.revision_of is null then
  raise exception 'Only a draft revision can be cancelled' using errcode='22023';
 end if;
 update public.financial_budgets set status='cancelled',cancelled_by=auth.uid(),cancelled_at=now() where id=p_budget_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_budget.organization_id,v_budget.branch_id,auth.uid(),'financial_budget.revision_cancelled','financial_budgets',p_budget_id,
  jsonb_build_object('status','draft','revision_of',v_budget.revision_of),
  jsonb_build_object('status','cancelled','cancelled_at',now()));
end;
$$;

create or replace function private.close_financial_budget_impl(p_budget_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp
as $$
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
end;
$$;

create or replace function private.financial_budget_vs_actual_impl(p_budget_id uuid)
returns table(
 budget_line_id uuid,month_start date,account_id uuid,account_code text,account_name_ar text,account_name_en text,
 cost_center_id uuid,cost_center_code text,cost_center_name_ar text,cost_center_name_en text,
 budget_amount numeric,actual_amount numeric,variance numeric,variance_percent numeric
)
language plpgsql stable security definer set search_path=public,private,pg_temp
as $$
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
end;
$$;

create or replace function public.create_financial_budget(p_organization_id uuid,p_branch_id uuid,p_budget_code text,p_name_ar text,p_name_en text,p_start_date date,p_end_date date)
returns uuid language sql security invoker set search_path=public,private,pg_temp
as $$ select private.create_financial_budget_impl(p_organization_id,p_branch_id,p_budget_code,p_name_ar,p_name_en,p_start_date,p_end_date); $$;

create or replace function public.save_financial_budget_line(p_budget_id uuid,p_account_id uuid,p_cost_center_id uuid,p_month_start date,p_budget_amount numeric)
returns uuid language sql security invoker set search_path=public,private,pg_temp
as $$ select private.save_financial_budget_line_impl(p_budget_id,p_account_id,p_cost_center_id,p_month_start,p_budget_amount); $$;

create or replace function public.approve_financial_budget(p_budget_id uuid)
returns void language sql security invoker set search_path=public,private,pg_temp
as $$ select private.approve_financial_budget_impl(p_budget_id); $$;

create or replace function public.create_financial_budget_revision(p_budget_id uuid)
returns uuid language sql security invoker set search_path=public,private,pg_temp
as $$ select private.create_financial_budget_revision_impl(p_budget_id); $$;

create or replace function public.cancel_financial_budget_revision(p_budget_id uuid)
returns void language sql security invoker set search_path=public,private,pg_temp
as $$ select private.cancel_financial_budget_revision_impl(p_budget_id); $$;

create or replace function public.close_financial_budget(p_budget_id uuid)
returns void language sql security invoker set search_path=public,private,pg_temp
as $$ select private.close_financial_budget_impl(p_budget_id); $$;

create or replace function public.financial_budget_vs_actual(p_budget_id uuid)
returns table(
 budget_line_id uuid,month_start date,account_id uuid,account_code text,account_name_ar text,account_name_en text,
 cost_center_id uuid,cost_center_code text,cost_center_name_ar text,cost_center_name_en text,
 budget_amount numeric,actual_amount numeric,variance numeric,variance_percent numeric
)
language sql stable security invoker set search_path=public,private,pg_temp
as $$ select * from private.financial_budget_vs_actual_impl(p_budget_id); $$;

revoke all on function private.create_financial_budget_impl(uuid,uuid,text,text,text,date,date),
 private.save_financial_budget_line_impl(uuid,uuid,uuid,date,numeric),
 private.approve_financial_budget_impl(uuid),private.create_financial_budget_revision_impl(uuid),
 private.cancel_financial_budget_revision_impl(uuid),private.close_financial_budget_impl(uuid),
 private.financial_budget_vs_actual_impl(uuid)
from public,anon;
grant execute on function private.create_financial_budget_impl(uuid,uuid,text,text,text,date,date),
 private.save_financial_budget_line_impl(uuid,uuid,uuid,date,numeric),
 private.approve_financial_budget_impl(uuid),private.create_financial_budget_revision_impl(uuid),
 private.cancel_financial_budget_revision_impl(uuid),private.close_financial_budget_impl(uuid),
 private.financial_budget_vs_actual_impl(uuid)
to authenticated;

revoke all on function public.create_financial_budget(uuid,uuid,text,text,text,date,date),
 public.save_financial_budget_line(uuid,uuid,uuid,date,numeric),public.approve_financial_budget(uuid),
 public.create_financial_budget_revision(uuid),public.cancel_financial_budget_revision(uuid),
 public.close_financial_budget(uuid),public.financial_budget_vs_actual(uuid)
from public,anon;
grant execute on function public.create_financial_budget(uuid,uuid,text,text,text,date,date),
 public.save_financial_budget_line(uuid,uuid,uuid,date,numeric),public.approve_financial_budget(uuid),
 public.create_financial_budget_revision(uuid),public.cancel_financial_budget_revision(uuid),
 public.close_financial_budget(uuid),public.financial_budget_vs_actual(uuid)
to authenticated;
