-- Branch-scoped financial budgets with monthly account/cost-center targets and actual comparison.
create table if not exists public.financial_budgets(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete restrict,
 branch_id uuid not null references public.branches(id) on delete restrict,
 budget_code text not null,
 name_ar text not null,
 name_en text not null,
 start_date date not null,
 end_date date not null,
 status text not null default 'draft' check(status in('draft','approved','closed')),
 created_by uuid references auth.users(id) on delete set null,
 approved_by uuid references auth.users(id) on delete set null,
 approved_at timestamptz,
 created_at timestamptz not null default now(),
 constraint financial_budgets_dates check(start_date<=end_date),
 constraint financial_budgets_code_nonblank check(length(trim(budget_code))>0),
 constraint financial_budgets_names_nonblank check(length(trim(name_ar))>0 and length(trim(name_en))>0),
 unique(branch_id,budget_code)
);
create table if not exists public.financial_budget_lines(
 id uuid primary key default gen_random_uuid(),
 budget_id uuid not null references public.financial_budgets(id) on delete restrict,
 organization_id uuid not null references public.organizations(id) on delete restrict,
 branch_id uuid not null references public.branches(id) on delete restrict,
 account_id uuid not null references public.chart_of_accounts(id) on delete restrict,
 cost_center_id uuid references public.cost_centers(id) on delete restrict,
 month_start date not null,
 budget_amount numeric(18,2) not null check(budget_amount>0),
 created_by uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default now(),
 constraint financial_budget_lines_month check(month_start=date_trunc('month',month_start)::date)
);
create unique index if not exists financial_budget_lines_no_center_uq on public.financial_budget_lines(budget_id,account_id,month_start) where cost_center_id is null;
create unique index if not exists financial_budget_lines_center_uq on public.financial_budget_lines(budget_id,account_id,month_start,cost_center_id) where cost_center_id is not null;
create index if not exists financial_budgets_branch_period_idx on public.financial_budgets(branch_id,start_date,end_date,status);
create index if not exists financial_budget_lines_budget_month_idx on public.financial_budget_lines(budget_id,month_start,account_id);
alter table public.financial_budgets enable row level security;
alter table public.financial_budget_lines enable row level security;
drop policy if exists financial_budgets_select on public.financial_budgets;
create policy financial_budgets_select on public.financial_budgets for select to authenticated
using(private.has_permission('accounting.view',branch_id) or private.has_permission('reports.view',branch_id));
drop policy if exists financial_budget_lines_select on public.financial_budget_lines;
create policy financial_budget_lines_select on public.financial_budget_lines for select to authenticated
using(private.has_permission('accounting.view',branch_id) or private.has_permission('reports.view',branch_id));
revoke insert,update,delete on public.financial_budgets,public.financial_budget_lines from anon,authenticated;
grant select on public.financial_budgets,public.financial_budget_lines to authenticated;

create or replace function public.create_financial_budget(
 p_organization_id uuid,p_branch_id uuid,p_budget_code text,p_name_ar text,p_name_en text,p_start_date date,p_end_date date
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 if not private.has_permission('accounting.journal.create',p_branch_id) then raise exception 'You do not have permission to manage budgets' using errcode='42501';end if;
 if not exists(select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id and b.is_active) then raise exception 'Branch does not belong to organization or is inactive' using errcode='22023';end if;
 if nullif(trim(p_budget_code),'') is null or nullif(trim(p_name_ar),'') is null or nullif(trim(p_name_en),'') is null or p_start_date is null or p_end_date<p_start_date then raise exception 'Budget details or date range are invalid' using errcode='23514';end if;
 insert into public.financial_budgets(organization_id,branch_id,budget_code,name_ar,name_en,start_date,end_date,created_by)
 values(p_organization_id,p_branch_id,upper(trim(p_budget_code)),trim(p_name_ar),trim(p_name_en),p_start_date,p_end_date,auth.uid())
 returning id into v_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,p_branch_id,auth.uid(),'financial_budget.created','financial_budgets',v_id,
 jsonb_build_object('budget_code',upper(trim(p_budget_code)),'start_date',p_start_date,'end_date',p_end_date));
 return v_id;
end $$;

create or replace function public.save_financial_budget_line(
 p_budget_id uuid,p_account_id uuid,p_cost_center_id uuid,p_month_start date,p_budget_amount numeric
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_budget public.financial_budgets%rowtype;v_account public.chart_of_accounts%rowtype;v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 select * into v_budget from public.financial_budgets where id=p_budget_id for update;
 if not found then raise exception 'Budget not found' using errcode='P0002';end if;
 if not private.has_permission('accounting.journal.create',v_budget.branch_id) then raise exception 'You do not have permission to edit budgets' using errcode='42501';end if;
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
end $$;

create or replace function public.approve_financial_budget(p_budget_id uuid) returns void
language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_budget public.financial_budgets%rowtype;v_count integer;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 select * into v_budget from public.financial_budgets where id=p_budget_id for update;
 if not found then raise exception 'Budget not found' using errcode='P0002';end if;
 if not private.has_permission('accounting.journal.create',v_budget.branch_id) then raise exception 'You do not have permission to approve budgets' using errcode='42501';end if;
 if v_budget.status<>'draft' then raise exception 'Only draft budgets can be approved' using errcode='22023';end if;
 select count(*) into v_count from public.financial_budget_lines where budget_id=p_budget_id;
 if v_count=0 then raise exception 'A budget needs at least one monthly line before approval' using errcode='23514';end if;
 update public.financial_budgets set status='approved',approved_by=auth.uid(),approved_at=now() where id=p_budget_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_budget.organization_id,v_budget.branch_id,auth.uid(),'financial_budget.approved','financial_budgets',p_budget_id,
 jsonb_build_object('status','draft'),jsonb_build_object('status','approved','line_count',v_count));
end $$;

create or replace function public.financial_budget_vs_actual(p_budget_id uuid)
returns table(
 budget_line_id uuid,month_start date,account_id uuid,account_code text,account_name_ar text,account_name_en text,
 cost_center_id uuid,cost_center_code text,cost_center_name_ar text,cost_center_name_en text,
 budget_amount numeric,actual_amount numeric,variance numeric,variance_percent numeric
) language plpgsql stable security definer set search_path=public,private,pg_temp as $$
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
end $$;

revoke all on function public.create_financial_budget(uuid,uuid,text,text,text,date,date) from public,anon;
revoke all on function public.save_financial_budget_line(uuid,uuid,uuid,date,numeric) from public,anon;
revoke all on function public.approve_financial_budget(uuid) from public,anon;
revoke all on function public.financial_budget_vs_actual(uuid) from public,anon;
grant execute on function public.create_financial_budget(uuid,uuid,text,text,text,date,date) to authenticated;
grant execute on function public.save_financial_budget_line(uuid,uuid,uuid,date,numeric) to authenticated;
grant execute on function public.approve_financial_budget(uuid) to authenticated;
grant execute on function public.financial_budget_vs_actual(uuid) to authenticated;
