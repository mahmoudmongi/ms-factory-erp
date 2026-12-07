alter table public.financial_budgets
 add column if not exists cancelled_by uuid references auth.users(id) on delete set null,
 add column if not exists cancelled_at timestamptz;
alter table public.financial_budgets drop constraint if exists financial_budgets_status_check;
alter table public.financial_budgets add constraint financial_budgets_status_check
 check(status in('draft','approved','closed','superseded','cancelled'));

create or replace function public.cancel_financial_budget_revision(p_budget_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $function$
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
end $function$;
revoke all on function public.cancel_financial_budget_revision(uuid) from public,anon;
grant execute on function public.cancel_financial_budget_revision(uuid) to authenticated;
