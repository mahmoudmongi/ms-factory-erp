create or replace function private.accounting_set_cash_flow_category_impl(
  p_branch_id uuid,
  p_account_id uuid,
  p_category text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_org uuid;
  v_account_org uuid;
  v_old_category text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if p_category not in ('operating','investing','financing','unclassified','excluded') then
    raise exception 'Unsupported cash flow category' using errcode='22023';
  end if;
  select organization_id into v_org from public.branches where id=p_branch_id;
  if v_org is null then raise exception 'Branch not found' using errcode='P0002'; end if;
  if not private.has_permission('accounting.manage',p_branch_id) then
    raise exception 'Accounting management permission required' using errcode='42501';
  end if;
  select organization_id,cash_flow_category into v_account_org,v_old_category
  from public.chart_of_accounts where id=p_account_id for update;
  if not found or v_account_org<>v_org then
    raise exception 'Account does not belong to the selected organization' using errcode='22023';
  end if;
  update public.chart_of_accounts set cash_flow_category=p_category where id=p_account_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_org,p_branch_id,auth.uid(),'accounting.cash_flow_category.updated','chart_of_accounts',p_account_id,
    jsonb_build_object('cash_flow_category',v_old_category),
    jsonb_build_object('cash_flow_category',p_category));
end;
$function$;

revoke all on function private.accounting_set_cash_flow_category_impl(uuid,uuid,text) from public,anon;
grant execute on function private.accounting_set_cash_flow_category_impl(uuid,uuid,text) to authenticated,service_role;

create or replace function public.accounting_set_cash_flow_category(
  p_branch_id uuid,
  p_account_id uuid,
  p_category text
)
returns void
language sql
security invoker
set search_path = 'public','private','pg_temp'
as $function$
  select private.accounting_set_cash_flow_category_impl($1,$2,$3);
$function$;

revoke all on function public.accounting_set_cash_flow_category(uuid,uuid,text) from public,anon;
grant execute on function public.accounting_set_cash_flow_category(uuid,uuid,text) to authenticated;

comment on function public.accounting_set_cash_flow_category(uuid,uuid,text) is
'SECURITY INVOKER wrapper for the audited private cash flow account classification update.';
