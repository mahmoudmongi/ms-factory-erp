-- Fixed asset register and atomic straight-line monthly depreciation.
create table if not exists public.fixed_assets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  branch_id uuid not null references public.branches(id) on delete restrict,
  asset_code text not null,
  name_ar text not null,
  name_en text not null,
  acquisition_date date not null,
  in_service_date date not null,
  acquisition_cost numeric(18,2) not null check (acquisition_cost>0),
  residual_value numeric(18,2) not null default 0 check (residual_value>=0),
  useful_life_months integer not null check (useful_life_months>0),
  asset_account_id uuid not null references public.chart_of_accounts(id) on delete restrict,
  accumulated_depreciation_account_id uuid not null references public.chart_of_accounts(id) on delete restrict,
  depreciation_expense_account_id uuid not null references public.chart_of_accounts(id) on delete restrict,
  cost_center_id uuid references public.cost_centers(id) on delete restrict,
  status text not null default 'active' check (status in ('active','suspended','fully_depreciated','disposed')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint fixed_assets_code_nonblank check (length(trim(asset_code))>0),
  constraint fixed_assets_names_nonblank check (length(trim(name_ar))>0 and length(trim(name_en))>0),
  constraint fixed_assets_residual_below_cost check (residual_value<acquisition_cost),
  constraint fixed_assets_dates_valid check (in_service_date>=acquisition_date),
  constraint fixed_assets_accounts_distinct check (
    asset_account_id<>accumulated_depreciation_account_id
    and asset_account_id<>depreciation_expense_account_id
    and accumulated_depreciation_account_id<>depreciation_expense_account_id
  ),
  unique(organization_id,asset_code)
);
create table if not exists public.fixed_asset_depreciations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  branch_id uuid not null references public.branches(id) on delete restrict,
  asset_id uuid not null references public.fixed_assets(id) on delete restrict,
  period_start date not null,
  period_end date not null,
  depreciation_amount numeric(18,2) not null check (depreciation_amount>0),
  journal_id uuid not null references public.journals(id) on delete restrict,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint fixed_asset_depreciation_period_month check (
    period_start=date_trunc('month',period_start)::date
    and period_end=(period_start+interval '1 month - 1 day')::date
  ),
  unique(asset_id,period_start)
);
create index if not exists fixed_assets_branch_status_idx on public.fixed_assets(branch_id,status,asset_code);
create index if not exists fixed_asset_depreciations_asset_period_idx on public.fixed_asset_depreciations(asset_id,period_start desc);
create index if not exists fixed_asset_depreciations_journal_idx on public.fixed_asset_depreciations(journal_id);

alter table public.fixed_assets enable row level security;
alter table public.fixed_asset_depreciations enable row level security;
drop policy if exists fixed_assets_select on public.fixed_assets;
create policy fixed_assets_select on public.fixed_assets for select to authenticated
using (private.has_permission('accounting.view',branch_id) or private.has_permission('reports.view',branch_id));
drop policy if exists fixed_asset_depreciations_select on public.fixed_asset_depreciations;
create policy fixed_asset_depreciations_select on public.fixed_asset_depreciations for select to authenticated
using (private.has_permission('accounting.view',branch_id) or private.has_permission('reports.view',branch_id));

create or replace function public.create_fixed_asset(
 p_organization_id uuid,p_branch_id uuid,p_asset_code text,p_name_ar text,p_name_en text,
 p_acquisition_date date,p_in_service_date date,p_acquisition_cost numeric,p_residual_value numeric,
 p_useful_life_months integer,p_asset_account_id uuid,p_accumulated_depreciation_account_id uuid,
 p_depreciation_expense_account_id uuid,p_cost_center_id uuid default null
) returns uuid
language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_id uuid; v_account_count integer;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('accounting.journal.create',p_branch_id) then
  raise exception 'You do not have permission to manage fixed assets' using errcode='42501';
 end if;
 if not exists(select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id and b.is_active) then
  raise exception 'Branch does not belong to organization or is inactive' using errcode='22023';
 end if;
 if nullif(trim(p_asset_code),'') is null or nullif(trim(p_name_ar),'') is null or nullif(trim(p_name_en),'') is null
 or p_acquisition_date is null or p_in_service_date<p_acquisition_date or p_acquisition_cost<=0
 or p_residual_value<0 or p_residual_value>=p_acquisition_cost or p_useful_life_months<=0 then
  raise exception 'Fixed asset details or depreciation inputs are invalid' using errcode='23514';
 end if;
 select count(*) into v_account_count from public.chart_of_accounts ca
 where ca.organization_id=p_organization_id and ca.is_active and ca.allow_posting
 and ca.id in (p_asset_account_id,p_accumulated_depreciation_account_id,p_depreciation_expense_account_id);
 if v_account_count<>3 then raise exception 'All three posting accounts must be active accounts in this organization' using errcode='23514'; end if;
 if not exists(select 1 from public.chart_of_accounts where id=p_asset_account_id and account_type='asset' and organization_id=p_organization_id)
 or not exists(select 1 from public.chart_of_accounts where id=p_accumulated_depreciation_account_id and account_type='asset' and organization_id=p_organization_id)
 or not exists(select 1 from public.chart_of_accounts where id=p_depreciation_expense_account_id and account_type='expense' and organization_id=p_organization_id)
 or p_asset_account_id=p_accumulated_depreciation_account_id
 or p_asset_account_id=p_depreciation_expense_account_id
 or p_accumulated_depreciation_account_id=p_depreciation_expense_account_id then
  raise exception 'Fixed asset accounts must be distinct: asset, accumulated depreciation and depreciation expense' using errcode='23514';
 end if;
 if p_cost_center_id is not null and not exists(
  select 1 from public.cost_centers cc where cc.id=p_cost_center_id and cc.organization_id=p_organization_id
  and cc.branch_id=p_branch_id and cc.is_active
 ) then raise exception 'Cost center is inactive or belongs to another branch' using errcode='23514'; end if;
 insert into public.fixed_assets(
  organization_id,branch_id,asset_code,name_ar,name_en,acquisition_date,in_service_date,
  acquisition_cost,residual_value,useful_life_months,asset_account_id,
  accumulated_depreciation_account_id,depreciation_expense_account_id,cost_center_id,created_by
 ) values(
  p_organization_id,p_branch_id,upper(trim(p_asset_code)),trim(p_name_ar),trim(p_name_en),
  p_acquisition_date,p_in_service_date,round(p_acquisition_cost,2),round(p_residual_value,2),
  p_useful_life_months,p_asset_account_id,p_accumulated_depreciation_account_id,
  p_depreciation_expense_account_id,p_cost_center_id,auth.uid()
 ) returning id into v_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,p_branch_id,auth.uid(),'fixed_asset.created','fixed_assets',v_id,
 jsonb_build_object('asset_code',upper(trim(p_asset_code)),'acquisition_cost',p_acquisition_cost,
 'residual_value',p_residual_value,'useful_life_months',p_useful_life_months));
 return v_id;
end $$;

create or replace function public.post_fixed_asset_depreciation(p_asset_id uuid,p_period_start date)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare
 v_asset public.fixed_assets%rowtype; v_period_end date; v_prior numeric; v_remaining numeric;
 v_monthly numeric; v_amount numeric; v_journal_id uuid; v_journal_no text;
 v_asset_account public.chart_of_accounts%rowtype; v_accum_account public.chart_of_accounts%rowtype;
 v_expense_account public.chart_of_accounts%rowtype; v_currency text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_asset from public.fixed_assets where id=p_asset_id for update;
 if not found then raise exception 'Fixed asset not found' using errcode='P0002'; end if;
 if not private.has_permission('accounting.journal.create',v_asset.branch_id)
 or not private.has_permission('accounting.journal.post',v_asset.branch_id) then
  raise exception 'You need journal create and post permissions to depreciate fixed assets' using errcode='42501';
 end if;
 if p_period_start is null or p_period_start<>date_trunc('month',p_period_start)::date then
  raise exception 'Depreciation period must be the first day of a month' using errcode='22023';
 end if;
 v_period_end:=(p_period_start+interval '1 month - 1 day')::date;
 if p_period_start<date_trunc('month',v_asset.in_service_date)::date then
  raise exception 'Depreciation cannot start before the asset is in service' using errcode='22023';
 end if;
 if v_period_end>current_date then raise exception 'Future depreciation periods cannot be posted' using errcode='22023'; end if;
 if v_asset.status<>'active' then raise exception 'Only active fixed assets can be depreciated' using errcode='22023'; end if;
 if exists(select 1 from public.fixed_asset_depreciations d where d.asset_id=p_asset_id and d.period_start=p_period_start) then
  raise exception 'Depreciation has already been posted for this asset and period' using errcode='23505';
 end if;
 select coalesce(sum(d.depreciation_amount),0) into v_prior from public.fixed_asset_depreciations d where d.asset_id=p_asset_id;
 v_remaining:=round(v_asset.acquisition_cost-v_asset.residual_value-v_prior,2);
 if v_remaining<=0 then raise exception 'Asset is already fully depreciated' using errcode='22023'; end if;
 v_monthly:=round((v_asset.acquisition_cost-v_asset.residual_value)/v_asset.useful_life_months,2);
 v_amount:=least(v_monthly,v_remaining);
 if v_amount<=0 then raise exception 'Calculated depreciation is zero' using errcode='22023'; end if;
 select * into v_asset_account from public.chart_of_accounts where id=v_asset.asset_account_id and organization_id=v_asset.organization_id;
 select * into v_accum_account from public.chart_of_accounts where id=v_asset.accumulated_depreciation_account_id and organization_id=v_asset.organization_id;
 select * into v_expense_account from public.chart_of_accounts where id=v_asset.depreciation_expense_account_id and organization_id=v_asset.organization_id;
 if not found or v_asset_account.id is null or v_accum_account.id is null or v_expense_account.id is null then
  raise exception 'A fixed asset posting account is no longer available' using errcode='23514';
 end if;
 select coalesce(o.base_currency,'EGP') into v_currency from public.organizations o where o.id=v_asset.organization_id;
 v_journal_no:='FADEP-'||to_char(p_period_start,'YYYYMM')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
 v_journal_id:=private.create_journal_draft_impl(
  v_asset.organization_id,v_asset.branch_id,v_journal_no,v_period_end,
  'Fixed asset depreciation · '||v_asset.asset_code||' · '||to_char(p_period_start,'YYYY-MM'),
  jsonb_build_array(
   jsonb_build_object('account_id',v_expense_account.id,'debit',v_amount,'credit',0,
    'description','Depreciation expense · '||v_asset.asset_code,'cost_center_id',v_asset.cost_center_id,
    'currency_code',v_currency,'exchange_rate',1),
   jsonb_build_object('account_id',v_accum_account.id,'debit',0,'credit',v_amount,
    'description','Accumulated depreciation · '||v_asset.asset_code,'cost_center_id',v_asset.cost_center_id,
    'currency_code',v_currency,'exchange_rate',1)
  )
 );
 perform private.post_journal_impl(v_journal_id);
 insert into public.fixed_asset_depreciations(
  organization_id,branch_id,asset_id,period_start,period_end,depreciation_amount,journal_id,created_by
 ) values(v_asset.organization_id,v_asset.branch_id,p_asset_id,p_period_start,v_period_end,v_amount,v_journal_id,auth.uid());
 if v_remaining-v_amount<=0 then
  update public.fixed_assets set status='fully_depreciated' where id=p_asset_id;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_asset.organization_id,v_asset.branch_id,auth.uid(),'fixed_asset.depreciation_posted',
 'fixed_assets',p_asset_id,jsonb_build_object('period_start',p_period_start,'period_end',v_period_end,
 'amount',v_amount,'journal_id',v_journal_id));
 return v_journal_id;
end $$;

revoke all on function public.create_fixed_asset(uuid,uuid,text,text,text,date,date,numeric,numeric,integer,uuid,uuid,uuid,uuid) from public,anon;
revoke all on function public.post_fixed_asset_depreciation(uuid,date) from public,anon;
grant execute on function public.create_fixed_asset(uuid,uuid,text,text,text,date,date,numeric,numeric,integer,uuid,uuid,uuid,uuid) to authenticated;
grant execute on function public.post_fixed_asset_depreciation(uuid,date) to authenticated;
