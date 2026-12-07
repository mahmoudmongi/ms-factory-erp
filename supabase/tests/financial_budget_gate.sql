-- QA-only budget CRUD, upsert, actual comparison and approval lock. Entire test rolls back.
begin;
do $$
declare
 v_user uuid;v_org uuid;v_branch uuid;v_account uuid;v_budget uuid;v_code text;v_month date;
 v_line uuid;v_line2 uuid;v_count integer;v_amount numeric;v_row record;v_locked boolean:=false;
begin
 select ur.user_id into v_user from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code='super_admin' limit 1;
 if v_user is null then raise exception 'QA super_admin user is required';end if;
 perform set_config('request.jwt.claim.sub',v_user::text,true);
 select b.organization_id,b.id into v_org,v_branch from public.user_branch_access uba join public.branches b on b.id=uba.branch_id
 where uba.user_id=v_user and b.is_active order by b.code limit 1;
 if v_branch is null then raise exception 'QA super_admin needs an active branch';end if;
 select id into v_account from public.chart_of_accounts where organization_id=v_org and account_type in('expense','cost_of_sales','revenue') and is_active and allow_posting order by account_code limit 1;
 if v_account is null then raise exception 'QA needs an active posting income or expense account';end if;
 v_month:=date_trunc('month',current_date)::date;
 v_code:='QA-BUD-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
 v_budget:=public.create_financial_budget(v_org,v_branch,v_code,'موازنة اختبار','Budget QA Test',date_trunc('year',current_date)::date,(date_trunc('year',current_date)+interval '1 year - 1 day')::date);
 v_line:=public.save_financial_budget_line(v_budget,v_account,null,v_month,1000);
 v_line2:=public.save_financial_budget_line(v_budget,v_account,null,v_month,1200);
 if v_line<>v_line2 then raise exception 'Budget line upsert did not preserve the existing row';end if;
 select count(*),max(budget_amount) into v_count,v_amount from public.financial_budget_lines where budget_id=v_budget;
 if v_count<>1 or v_amount<>1200 then raise exception 'Expected one updated budget line at 1200, got % / %',v_count,v_amount;end if;
 select * into v_row from public.financial_budget_vs_actual(v_budget);
 if v_row.budget_amount<>1200 or round(v_row.variance,2)<>round(v_row.actual_amount-1200,2) then raise exception 'Budget actual/variance calculation is inconsistent';end if;
 perform public.approve_financial_budget(v_budget);
 begin
  perform public.save_financial_budget_line(v_budget,v_account,null,v_month,1300);
  raise exception 'Approved budget unexpectedly accepted an edit';
 exception when invalid_parameter_value then v_locked:=true;
 end;
 if not v_locked then raise exception 'Approved budget was not locked';end if;
 raise notice 'Budget QA regression passed: branch budget, line upsert, actual comparison, approval and immutable approved state.';
end $$;
rollback;
