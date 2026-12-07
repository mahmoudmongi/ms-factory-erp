-- Harden fixed-asset period ordering, concurrent batch execution and direct-write boundaries.
revoke insert,update,delete on public.fixed_assets,public.fixed_asset_depreciations from anon,authenticated;
grant select on public.fixed_assets,public.fixed_asset_depreciations to authenticated;

create or replace function public.post_fixed_asset_depreciation(p_asset_id uuid,p_period_start date)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare
 v_asset public.fixed_assets%rowtype;v_end date;v_prior numeric;v_remaining numeric;v_monthly numeric;v_amount numeric;
 v_journal uuid;v_no text;v_currency text;v_next_period date;
 v_asset_account public.chart_of_accounts%rowtype;v_accum public.chart_of_accounts%rowtype;v_expense public.chart_of_accounts%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 select * into v_asset from public.fixed_assets where id=p_asset_id for update;
 if not found then raise exception 'Fixed asset not found' using errcode='P0002';end if;
 if not private.has_permission('accounting.journal.create',v_asset.branch_id) or not private.has_permission('accounting.journal.post',v_asset.branch_id) then
  raise exception 'You need journal create and post permissions to depreciate fixed assets' using errcode='42501';end if;
 if p_period_start is null or p_period_start<>date_trunc('month',p_period_start)::date then raise exception 'Depreciation period must be the first day of a month' using errcode='22023';end if;
 v_end:=(p_period_start+interval '1 month - 1 day')::date;
 if p_period_start<date_trunc('month',v_asset.in_service_date)::date or v_end>current_date then raise exception 'Depreciation period is before service or in the future' using errcode='22023';end if;
 if v_asset.status<>'active' then raise exception 'Only active fixed assets can be depreciated' using errcode='22023';end if;
 select coalesce(max(period_start)+interval '1 month',date_trunc('month',v_asset.in_service_date))::date into v_next_period
 from public.fixed_asset_depreciations where asset_id=p_asset_id;
 if p_period_start<>v_next_period then raise exception 'Depreciation months must be posted sequentially. Next eligible month is %',v_next_period using errcode='23514';end if;
 select coalesce(sum(depreciation_amount),0) into v_prior from public.fixed_asset_depreciations where asset_id=p_asset_id;
 v_remaining:=round(v_asset.acquisition_cost-v_asset.residual_value-v_prior,2);
 if v_remaining<=0 then raise exception 'Asset is already fully depreciated' using errcode='22023';end if;
 v_monthly:=round((v_asset.acquisition_cost-v_asset.residual_value)/v_asset.useful_life_months,2);v_amount:=least(v_monthly,v_remaining);
 if v_amount<=0 then raise exception 'Calculated depreciation is zero' using errcode='22023';end if;
 select * into v_asset_account from public.chart_of_accounts where id=v_asset.asset_account_id and organization_id=v_asset.organization_id;
 select * into v_accum from public.chart_of_accounts where id=v_asset.accumulated_depreciation_account_id and organization_id=v_asset.organization_id;
 select * into v_expense from public.chart_of_accounts where id=v_asset.depreciation_expense_account_id and organization_id=v_asset.organization_id;
 if v_asset_account.id is null or v_accum.id is null or v_expense.id is null then raise exception 'A fixed asset posting account is no longer available' using errcode='23514';end if;
 select coalesce(base_currency,'EGP') into v_currency from public.organizations where id=v_asset.organization_id;
 v_no:='FADEP-'||to_char(p_period_start,'YYYYMM')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
 v_journal:=private.create_journal_draft_impl(v_asset.organization_id,v_asset.branch_id,v_no,v_end,
 'Fixed asset depreciation · '||v_asset.asset_code||' · '||to_char(p_period_start,'YYYY-MM'),
 jsonb_build_array(
  jsonb_build_object('account_id',v_expense.id,'debit',v_amount,'credit',0,'description','Depreciation expense · '||v_asset.asset_code,'cost_center_id',v_asset.cost_center_id,'currency_code',v_currency,'exchange_rate',1),
  jsonb_build_object('account_id',v_accum.id,'debit',0,'credit',v_amount,'description','Accumulated depreciation · '||v_asset.asset_code,'cost_center_id',v_asset.cost_center_id,'currency_code',v_currency,'exchange_rate',1)
 ));
 perform private.post_journal_impl(v_journal);
 insert into public.fixed_asset_depreciations(organization_id,branch_id,asset_id,period_start,period_end,depreciation_amount,journal_id,created_by)
 values(v_asset.organization_id,v_asset.branch_id,p_asset_id,p_period_start,v_end,v_amount,v_journal,auth.uid());
 if v_remaining-v_amount<=0 then update public.fixed_assets set status='fully_depreciated' where id=p_asset_id;end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_asset.organization_id,v_asset.branch_id,auth.uid(),'fixed_asset.depreciation_posted','fixed_assets',p_asset_id,
 jsonb_build_object('period_start',p_period_start,'period_end',v_end,'amount',v_amount,'journal_id',v_journal));
 return v_journal;
end $$;

create or replace function public.post_fixed_asset_depreciation_batch(p_branch_id uuid,p_period_start date)
returns integer language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_asset record;v_count integer:=0;v_end date;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 if not private.has_permission('accounting.journal.create',p_branch_id) or not private.has_permission('accounting.journal.post',p_branch_id) then
  raise exception 'You need journal create and post permissions to run depreciation' using errcode='42501';end if;
 if p_period_start is null or p_period_start<>date_trunc('month',p_period_start)::date then raise exception 'Depreciation period must be the first day of a month' using errcode='22023';end if;
 v_end:=(p_period_start+interval '1 month - 1 day')::date;if v_end>current_date then raise exception 'Future depreciation periods cannot be posted' using errcode='22023';end if;
 perform 1 from public.branches b where b.id=p_branch_id and b.is_active for share;if not found then raise exception 'Branch not found or inactive' using errcode='P0002';end if;
 for v_asset in
  select a.id from public.fixed_assets a where a.branch_id=p_branch_id and a.status='active'
   and date_trunc('month',a.in_service_date)::date<=p_period_start
   and not exists(select 1 from public.fixed_asset_depreciations d where d.asset_id=a.id and d.period_start=p_period_start)
  order by a.asset_code for update
 loop
  begin
   perform public.post_fixed_asset_depreciation(v_asset.id,p_period_start);
   v_count:=v_count+1;
  exception when unique_violation then
   -- A concurrent batch may have completed the same asset/month after this cursor snapshot.
   null;
  end;
 end loop;
 return v_count;
end $$;
revoke all on function public.post_fixed_asset_depreciation(uuid,date) from public,anon;
revoke all on function public.post_fixed_asset_depreciation_batch(uuid,date) from public,anon;
grant execute on function public.post_fixed_asset_depreciation(uuid,date) to authenticated;
grant execute on function public.post_fixed_asset_depreciation_batch(uuid,date) to authenticated;
