-- Cancelled revisions remain in history; the next revision gets a new, never-reused version number.
CREATE OR REPLACE FUNCTION public.create_financial_budget_revision(p_budget_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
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
end $function$
;
CREATE OR REPLACE FUNCTION public.approve_financial_budget(p_budget_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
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
 update public.financial_budgets set status='approved',approved_by=auth.uid(),approved_at=now(),superseded_by=null,superseded_at=null
 where id=p_budget_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_budget.organization_id,v_budget.branch_id,auth.uid(),'financial_budget.approved','financial_budgets',p_budget_id,
  jsonb_build_object('status','draft'),jsonb_build_object('status','approved','line_count',v_count,'version_number',v_budget.version_number));
end $function$
;
grant execute on function public.create_financial_budget_revision(uuid) to authenticated;
grant execute on function public.approve_financial_budget(uuid) to authenticated;
