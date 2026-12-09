-- QA-only fixed asset depreciation regression. Entire test rolls back.
begin;
do $$
declare
 v_user uuid;v_org uuid;v_branch uuid;v_asset_account uuid;v_accum_account uuid;v_expense uuid;
 v_asset uuid;v_start date;v_code text;v_count integer;v_journal_count integer;v_total numeric;v_bad_order_rejected boolean:=false;
begin
 select ur.user_id into v_user from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code='super_admin' limit 1;
 if v_user is null then raise exception 'QA super_admin user is required';end if;
 perform set_config('request.jwt.claim.sub',v_user::text,true);
 select b.organization_id,b.id into v_org,v_branch from public.user_branch_access uba join public.branches b on b.id=uba.branch_id
 where uba.user_id=v_user and b.is_active order by b.code limit 1;
 if v_branch is null then raise exception 'QA super_admin needs an active branch';end if;
 select id into v_asset_account from public.chart_of_accounts where organization_id=v_org and account_type='asset' and is_active and allow_posting order by account_code limit 1;
 select id into v_accum_account from public.chart_of_accounts where organization_id=v_org and account_type='asset' and is_active and allow_posting and id<>v_asset_account order by account_code limit 1;
 select id into v_expense from public.chart_of_accounts where organization_id=v_org and account_type='expense' and is_active and allow_posting order by account_code limit 1;
 if v_asset_account is null or v_accum_account is null or v_expense is null then raise exception 'QA requires two active asset accounts and one expense account';end if;
 v_start:=(date_trunc('month',current_date)-interval '4 months')::date;
 if not exists(select 1 from public.financial_periods where organization_id=v_org and status='open' and v_start between start_date and end_date
 and (v_start+interval '1 month - 1 day')::date between start_date and end_date) then raise exception 'No open financial period for QA depreciation dates';end if;
 v_code:='QA-FA-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
 v_asset:=public.create_fixed_asset(v_org,v_branch,v_code,'أصل اختبار إهلاك','Depreciation QA Asset',v_start,v_start,12000,1200,12,v_asset_account,v_accum_account,v_expense,null);
 if public.post_fixed_asset_depreciation_batch(v_branch,v_start)<>1 then raise exception 'First monthly depreciation did not post';end if;
 if public.post_fixed_asset_depreciation_batch(v_branch,(v_start+interval '1 month')::date)<>1 then raise exception 'Second monthly depreciation did not post';end if;
 begin
  perform public.post_fixed_asset_depreciation_batch(v_branch,(v_start+interval '3 months')::date);
  raise exception 'Out-of-order month unexpectedly posted';
 exception when check_violation then v_bad_order_rejected:=true;
 end;
 if not v_bad_order_rejected then raise exception 'Out-of-order depreciation was not rejected';end if;
 if public.post_fixed_asset_depreciation_batch(v_branch,(v_start+interval '2 months')::date)<>1 then raise exception 'Third monthly depreciation did not post after catch-up';end if;
 if public.post_fixed_asset_depreciation_batch(v_branch,v_start)<>0 then raise exception 'Duplicate depreciation batch should return zero';end if;
 select count(*),sum(depreciation_amount) into v_journal_count,v_total from public.fixed_asset_depreciations where asset_id=v_asset;
 if v_journal_count<>3 or round(v_total,2)<>2700 then raise exception 'Expected 3 periods and 2700 total depreciation, got % periods / %',v_journal_count,v_total;end if;
 if exists(select 1 from public.fixed_asset_depreciations d join public.journals j on j.id=d.journal_id
  where d.asset_id=v_asset and (j.status<>'posted' or
   (select round(sum(debit)-sum(credit),2) from public.journal_lines where journal_id=j.id)<>0)) then
  raise exception 'A depreciation journal was not posted or balanced';
 end if;
 raise notice 'Fixed asset regression passed: 3 sequential periods, 900 each, out-of-order rejected, duplicate skipped, all journals balanced.';
end $$;
rollback;
