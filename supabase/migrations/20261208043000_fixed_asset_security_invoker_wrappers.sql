begin;
CREATE OR REPLACE FUNCTION private.create_fixed_asset_impl(p_organization_id uuid, p_branch_id uuid, p_asset_code text, p_name_ar text, p_name_en text, p_acquisition_date date, p_in_service_date date, p_acquisition_cost numeric, p_residual_value numeric, p_useful_life_months integer, p_asset_account_id uuid, p_accumulated_depreciation_account_id uuid, p_depreciation_expense_account_id uuid, p_cost_center_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_id uuid;v_count integer;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 if not private.has_permission('accounting.journal.create',p_branch_id) then raise exception 'You do not have permission to manage fixed assets' using errcode='42501';end if;
 if not exists(select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id and b.is_active) then raise exception 'Branch does not belong to organization or is inactive' using errcode='22023';end if;
 if nullif(trim(p_asset_code),'') is null or nullif(trim(p_name_ar),'') is null or nullif(trim(p_name_en),'') is null or p_acquisition_date is null or p_in_service_date<p_acquisition_date or p_acquisition_cost<=0 or p_residual_value<0 or p_residual_value>=p_acquisition_cost or p_useful_life_months<=0 then raise exception 'Fixed asset details or depreciation inputs are invalid' using errcode='23514';end if;
 select count(*) into v_count from public.chart_of_accounts ca where ca.organization_id=p_organization_id and ca.is_active and ca.allow_posting and ca.id in(p_asset_account_id,p_accumulated_depreciation_account_id,p_depreciation_expense_account_id);
 if v_count<>3 then raise exception 'All three posting accounts must be active accounts in this organization' using errcode='23514';end if;
 if not exists(select 1 from public.chart_of_accounts where id=p_asset_account_id and account_type='asset' and organization_id=p_organization_id) or not exists(select 1 from public.chart_of_accounts where id=p_accumulated_depreciation_account_id and account_type='asset' and organization_id=p_organization_id) or not exists(select 1 from public.chart_of_accounts where id=p_depreciation_expense_account_id and account_type='expense' and organization_id=p_organization_id) or p_asset_account_id=p_accumulated_depreciation_account_id or p_asset_account_id=p_depreciation_expense_account_id or p_accumulated_depreciation_account_id=p_depreciation_expense_account_id then raise exception 'Fixed asset accounts must be distinct and match their account types' using errcode='23514';end if;
 if p_cost_center_id is not null and not exists(select 1 from public.cost_centers cc where cc.id=p_cost_center_id and cc.organization_id=p_organization_id and cc.branch_id=p_branch_id and cc.is_active) then raise exception 'Cost center is inactive or belongs to another branch' using errcode='23514';end if;
 insert into public.fixed_assets(organization_id,branch_id,asset_code,name_ar,name_en,acquisition_date,in_service_date,acquisition_cost,residual_value,useful_life_months,asset_account_id,accumulated_depreciation_account_id,depreciation_expense_account_id,cost_center_id,created_by)
 values(p_organization_id,p_branch_id,upper(trim(p_asset_code)),trim(p_name_ar),trim(p_name_en),p_acquisition_date,p_in_service_date,round(p_acquisition_cost,2),round(p_residual_value,2),p_useful_life_months,p_asset_account_id,p_accumulated_depreciation_account_id,p_depreciation_expense_account_id,p_cost_center_id,auth.uid()) returning id into v_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data) values(p_organization_id,p_branch_id,auth.uid(),'fixed_asset.created','fixed_assets',v_id,jsonb_build_object('asset_code',upper(trim(p_asset_code)),'acquisition_cost',p_acquisition_cost,'residual_value',p_residual_value,'useful_life_months',p_useful_life_months));
 return v_id;
end $function$;

CREATE OR REPLACE FUNCTION private.post_fixed_asset_depreciation_batch_impl(p_branch_id uuid, p_period_start date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_asset record;v_count integer:=0;v_end date;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 if not private.has_permission('accounting.journal.create',p_branch_id) or not private.has_permission('accounting.journal.post',p_branch_id) then raise exception 'You need journal create and post permissions to run depreciation' using errcode='42501';end if;
 if p_period_start is null or p_period_start<>date_trunc('month',p_period_start)::date then raise exception 'Depreciation period must be the first day of a month' using errcode='22023';end if;
 v_end:=(p_period_start+interval '1 month - 1 day')::date;if v_end>current_date then raise exception 'Future depreciation periods cannot be posted' using errcode='22023';end if;
 perform 1 from public.branches b where b.id=p_branch_id and b.is_active for share;if not found then raise exception 'Branch not found or inactive' using errcode='P0002';end if;
 for v_asset in select a.id from public.fixed_assets a where a.branch_id=p_branch_id and a.status='active' and date_trunc('month',a.in_service_date)::date<=p_period_start and not exists(select 1 from public.fixed_asset_depreciations d where d.asset_id=a.id and d.period_start=p_period_start) order by a.asset_code for update
 loop begin perform private.post_fixed_asset_depreciation_impl(v_asset.id,p_period_start);v_count:=v_count+1;exception when unique_violation then null;end;end loop;
 return v_count;
end $function$;

CREATE OR REPLACE FUNCTION private.post_fixed_asset_depreciation_impl(p_asset_id uuid, p_period_start date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_asset public.fixed_assets%rowtype;v_end date;v_prior numeric;v_remaining numeric;v_monthly numeric;v_amount numeric;v_journal uuid;v_no text;v_currency text;v_next date;v_a public.chart_of_accounts%rowtype;v_d public.chart_of_accounts%rowtype;v_e public.chart_of_accounts%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 select * into v_asset from public.fixed_assets where id=p_asset_id for update;if not found then raise exception 'Fixed asset not found' using errcode='P0002';end if;
 if not private.has_permission('accounting.journal.create',v_asset.branch_id) or not private.has_permission('accounting.journal.post',v_asset.branch_id) then raise exception 'You need journal create and post permissions to depreciate fixed assets' using errcode='42501';end if;
 if p_period_start is null or p_period_start<>date_trunc('month',p_period_start)::date then raise exception 'Depreciation period must be the first day of a month' using errcode='22023';end if;
 v_end:=(p_period_start+interval '1 month - 1 day')::date;
 if p_period_start<date_trunc('month',v_asset.in_service_date)::date or v_end>current_date then raise exception 'Depreciation period is before service or in the future' using errcode='22023';end if;
 if v_asset.status<>'active' then raise exception 'Only active fixed assets can be depreciated' using errcode='22023';end if;
 select coalesce(max(period_start)+interval '1 month',date_trunc('month',v_asset.in_service_date))::date into v_next from public.fixed_asset_depreciations where asset_id=p_asset_id;
 if p_period_start<>v_next then raise exception 'Depreciation months must be posted sequentially. Next eligible month is %',v_next using errcode='23514';end if;
 select coalesce(sum(depreciation_amount),0) into v_prior from public.fixed_asset_depreciations where asset_id=p_asset_id;
 v_remaining:=round(v_asset.acquisition_cost-v_asset.residual_value-v_prior,2);if v_remaining<=0 then raise exception 'Asset is already fully depreciated' using errcode='22023';end if;
 v_monthly:=round((v_asset.acquisition_cost-v_asset.residual_value)/v_asset.useful_life_months,2);v_amount:=least(v_monthly,v_remaining);
 select * into v_a from public.chart_of_accounts where id=v_asset.asset_account_id and organization_id=v_asset.organization_id;
 select * into v_d from public.chart_of_accounts where id=v_asset.accumulated_depreciation_account_id and organization_id=v_asset.organization_id;
 select * into v_e from public.chart_of_accounts where id=v_asset.depreciation_expense_account_id and organization_id=v_asset.organization_id;
 if v_a.id is null or v_d.id is null or v_e.id is null then raise exception 'A fixed asset posting account is no longer available' using errcode='23514';end if;
 select coalesce(base_currency,'EGP') into v_currency from public.organizations where id=v_asset.organization_id;
 v_no:='FADEP-'||to_char(p_period_start,'YYYYMM')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
 v_journal:=private.create_journal_draft_impl(v_asset.organization_id,v_asset.branch_id,v_no,v_end,'Fixed asset depreciation · '||v_asset.asset_code||' · '||to_char(p_period_start,'YYYY-MM'),
 jsonb_build_array(jsonb_build_object('account_id',v_e.id,'debit',v_amount,'credit',0,'description','Depreciation expense · '||v_asset.asset_code,'cost_center_id',v_asset.cost_center_id,'currency_code',v_currency,'exchange_rate',1),jsonb_build_object('account_id',v_d.id,'debit',0,'credit',v_amount,'description','Accumulated depreciation · '||v_asset.asset_code,'cost_center_id',v_asset.cost_center_id,'currency_code',v_currency,'exchange_rate',1)));
 perform private.post_journal_impl(v_journal);
 insert into public.fixed_asset_depreciations(organization_id,branch_id,asset_id,period_start,period_end,depreciation_amount,journal_id,created_by) values(v_asset.organization_id,v_asset.branch_id,p_asset_id,p_period_start,v_end,v_amount,v_journal,auth.uid());
 if v_remaining-v_amount<=0 then update public.fixed_assets set status='fully_depreciated' where id=p_asset_id;end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data) values(v_asset.organization_id,v_asset.branch_id,auth.uid(),'fixed_asset.depreciation_posted','fixed_assets',p_asset_id,jsonb_build_object('period_start',p_period_start,'period_end',v_end,'amount',v_amount,'journal_id',v_journal));
 return v_journal;
end $function$;

CREATE OR REPLACE FUNCTION public.create_fixed_asset(p_organization_id uuid, p_branch_id uuid, p_asset_code text, p_name_ar text, p_name_en text, p_acquisition_date date, p_in_service_date date, p_acquisition_cost numeric, p_residual_value numeric, p_useful_life_months integer, p_asset_account_id uuid, p_accumulated_depreciation_account_id uuid, p_depreciation_expense_account_id uuid, p_cost_center_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE sql
 SECURITY INVOKER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.create_fixed_asset_impl(p_organization_id,p_branch_id,p_asset_code,p_name_ar,p_name_en,p_acquisition_date,p_in_service_date,p_acquisition_cost,p_residual_value,p_useful_life_months,p_asset_account_id,p_accumulated_depreciation_account_id,p_depreciation_expense_account_id,p_cost_center_id); $function$;

CREATE OR REPLACE FUNCTION public.post_fixed_asset_depreciation(p_asset_id uuid, p_period_start date)
 RETURNS uuid
 LANGUAGE sql
 SECURITY INVOKER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.post_fixed_asset_depreciation_impl(p_asset_id,p_period_start); $function$;

CREATE OR REPLACE FUNCTION public.post_fixed_asset_depreciation_batch(p_branch_id uuid, p_period_start date)
 RETURNS integer
 LANGUAGE sql
 SECURITY INVOKER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.post_fixed_asset_depreciation_batch_impl(p_branch_id,p_period_start); $function$;

grant usage on schema private to authenticated;
revoke all on function private.create_fixed_asset_impl(uuid,uuid,text,text,text,date,date,numeric,numeric,integer,uuid,uuid,uuid,uuid) from public, anon;
revoke all on function private.post_fixed_asset_depreciation_impl(uuid,date) from public, anon;
revoke all on function private.post_fixed_asset_depreciation_batch_impl(uuid,date) from public, anon;
grant execute on function private.create_fixed_asset_impl(uuid,uuid,text,text,text,date,date,numeric,numeric,integer,uuid,uuid,uuid,uuid) to authenticated;
grant execute on function private.post_fixed_asset_depreciation_impl(uuid,date) to authenticated;
grant execute on function private.post_fixed_asset_depreciation_batch_impl(uuid,date) to authenticated;
revoke all on function public.create_fixed_asset(uuid,uuid,text,text,text,date,date,numeric,numeric,integer,uuid,uuid,uuid,uuid) from public, anon;
revoke all on function public.post_fixed_asset_depreciation(uuid,date) from public, anon;
revoke all on function public.post_fixed_asset_depreciation_batch(uuid,date) from public, anon;
grant execute on function public.create_fixed_asset(uuid,uuid,text,text,text,date,date,numeric,numeric,integer,uuid,uuid,uuid,uuid) to authenticated;
grant execute on function public.post_fixed_asset_depreciation(uuid,date) to authenticated;
grant execute on function public.post_fixed_asset_depreciation_batch(uuid,date) to authenticated;
commit;