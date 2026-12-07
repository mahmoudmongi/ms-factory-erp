create or replace function public.create_financial_budget(
 p_organization_id uuid,p_branch_id uuid,p_budget_code text,p_name_ar text,p_name_en text,p_start_date date,p_end_date date
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 if not private.has_permission('accounting.journal.create',p_branch_id) then raise exception 'You do not have permission to manage budgets' using errcode='42501';end if;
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
end $$;
revoke all on function public.create_financial_budget(uuid,uuid,text,text,text,date,date) from public,anon;
grant execute on function public.create_financial_budget(uuid,uuid,text,text,text,date,date) to authenticated;