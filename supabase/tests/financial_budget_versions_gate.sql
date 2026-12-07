-- QA-only budget versioning, annual close and independent approval permissions. Entire test rolls back.
-- Covers revision copying/cancellation, non-reused versions, accountant manage-only access, admin approval and annual close guards.
begin;
do $qa$
declare
 v_user uuid;v_org uuid;v_branch uuid;v_account uuid;v_budget uuid;v_revision uuid;v_cancelled uuid;v_cancelled_again uuid;v_future uuid;
 v_code text;v_access record;v_role uuid;v_count integer;v_amount numeric;v_locked boolean:=false;v_future_locked boolean:=false;
begin
 if exists(
  select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in(
   'create_financial_budget','save_financial_budget_line','approve_financial_budget',
   'create_financial_budget_revision','cancel_financial_budget_revision','close_financial_budget','financial_budget_vs_actual'
  ) and p.prosecdef
 ) then raise exception 'Budget public RPC wrappers must remain SECURITY INVOKER'; end if;
 if (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and p.proname in(
   'create_financial_budget_impl','save_financial_budget_line_impl','approve_financial_budget_impl',
   'create_financial_budget_revision_impl','cancel_financial_budget_revision_impl','close_financial_budget_impl','financial_budget_vs_actual_impl'
  ) and p.prosecdef)<>7 then
  raise exception 'Budget private implementations must remain SECURITY DEFINER';
 end if;
 select ur.user_id into v_user from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code='super_admin' limit 1;
 if v_user is null then raise exception 'QA super_admin user is required'; end if;
 select b.organization_id,b.id into v_org,v_branch from public.user_branch_access uba join public.branches b on b.id=uba.branch_id
 where uba.user_id=v_user and b.is_active order by b.code limit 1;
 if v_branch is null then raise exception 'QA super_admin needs an active branch'; end if;
 select id into v_account from public.chart_of_accounts where organization_id=v_org and account_type in('expense','cost_of_sales','revenue') and is_active and allow_posting order by account_code limit 1;
 if v_account is null then raise exception 'QA needs an active posting income or expense account'; end if;
 perform set_config('request.jwt.claim.sub',v_user::text,true);
 delete from public.user_module_access where user_id=v_user and module_code='accounting';
 v_code:='QA-VERS-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
 v_budget:=public.create_financial_budget(v_org,v_branch,v_code,'موازنة سنوية','Annual Budget',date '2025-01-01',date '2025-12-31');
 perform public.save_financial_budget_line(v_budget,v_account,null,date '2025-01-01',1000);
 perform public.approve_financial_budget(v_budget);

 -- Accountant can create and edit revisions, but cannot approve or close.
 delete from public.user_roles where user_id=v_user;
 select id into v_role from public.roles where code='accountant';
 insert into public.user_roles(user_id,role_id) values(v_user,v_role);
 select * into v_access from public.get_my_budget_access(v_branch);
 if not v_access.can_view or not v_access.can_manage or v_access.can_approve or v_access.can_close then
  raise exception 'Accountant budget permission matrix is incorrect: %',row_to_json(v_access);
 end if;
 v_revision:=public.create_financial_budget_revision(v_budget);
 if not exists(select 1 from public.financial_budgets where id=v_revision and version_number=2 and revision_of=v_budget and status='draft') then
  raise exception 'Budget revision metadata/version was not created correctly';
 end if;
 select count(*),max(budget_amount) into v_count,v_amount from public.financial_budget_lines where budget_id=v_revision;
 if v_count<>1 or v_amount<>1000 then raise exception 'Budget revision did not copy its original lines'; end if;
 perform public.save_financial_budget_line(v_revision,v_account,null,date '2025-01-01',1500);
 if (select budget_amount from public.financial_budget_lines where budget_id=v_budget)<>1000 then
  raise exception 'Editing a revision changed the approved source budget';
 end if;
 begin
  perform public.create_financial_budget_revision(v_budget);
  raise exception 'A second draft revision was unexpectedly created';
 exception when unique_violation then null;
 end;
 begin
  perform public.approve_financial_budget(v_revision);
  raise exception 'Accountant unexpectedly approved a budget';
 exception when insufficient_privilege then null;
 end;

 -- Admin has the separate approval and close authorities.
 delete from public.user_roles where user_id=v_user;
 select id into v_role from public.roles where code='admin';
 insert into public.user_roles(user_id,role_id) values(v_user,v_role);
 select * into v_access from public.get_my_budget_access(v_branch);
 if not v_access.can_manage or not v_access.can_approve or not v_access.can_close then
  raise exception 'Admin budget permission matrix is incorrect: %',row_to_json(v_access);
 end if;
 begin
  perform public.close_financial_budget(v_budget);
  raise exception 'Approved source budget unexpectedly closed while a draft revision existed';
 exception when invalid_parameter_value then v_locked:=true;
 end;
 if not v_locked then raise exception 'Open revision close guard did not run'; end if;
 perform public.approve_financial_budget(v_revision);
 if not exists(select 1 from public.financial_budgets where id=v_budget and status='superseded' and superseded_by=v_revision and superseded_at is not null) then
  raise exception 'Approving a revision did not supersede the previous version';
 end if;
 v_cancelled:=public.create_financial_budget_revision(v_revision);
 if not exists(select 1 from public.financial_budgets where id=v_cancelled and version_number=3 and status='draft') then
  raise exception 'Third budget version was not created after approval';
 end if;
 perform public.cancel_financial_budget_revision(v_cancelled);
 if not exists(select 1 from public.financial_budgets where id=v_cancelled and status='cancelled' and cancelled_by=v_user and cancelled_at is not null) then
  raise exception 'Cancelled revision history was not preserved';
 end if;
 v_cancelled_again:=public.create_financial_budget_revision(v_revision);
 if not exists(select 1 from public.financial_budgets where id=v_cancelled_again and version_number=4 and status='draft') then
  raise exception 'Cancelled version number was reused instead of incremented';
 end if;
 perform public.cancel_financial_budget_revision(v_cancelled_again);
 perform public.close_financial_budget(v_revision);
 if not exists(select 1 from public.financial_budgets where id=v_revision and status='closed' and closed_by=v_user and closed_at is not null) then
  raise exception 'Annual budget close did not set its close metadata';
 end if;
 select count(*),max(budget_amount) into v_count,v_amount from public.financial_budget_vs_actual(v_budget);
 if v_count<>1 or v_amount<>1000 then raise exception 'Superseded budget version is not available for historical comparison'; end if;
 select count(*),max(budget_amount) into v_count,v_amount from public.financial_budget_vs_actual(v_revision);
 if v_count<>1 or v_amount<>1500 then raise exception 'Closed budget version is not available for historical comparison'; end if;
 begin
  perform public.create_financial_budget_revision(v_revision);
  raise exception 'A closed budget unexpectedly accepted a revision';
 exception when invalid_parameter_value then null;
 end;

 v_future:=public.create_financial_budget(v_org,v_branch,v_code||'-FUTURE','موازنة مستقبلية','Future Budget',date '2026-01-01',date '2026-12-31');
 perform public.save_financial_budget_line(v_future,v_account,null,date '2026-01-01',500);
 perform public.approve_financial_budget(v_future);
 begin
  perform public.close_financial_budget(v_future);
  raise exception 'Future budget unexpectedly closed before period end';
 exception when invalid_parameter_value then v_future_locked:=true;
 end;
 if not v_future_locked then raise exception 'Future budget close guard did not run'; end if;
 raise notice 'Budget version QA passed: accountant revisions, separate approval, superseded history, annual close and close-date guards.';
end
$qa$;
rollback;
