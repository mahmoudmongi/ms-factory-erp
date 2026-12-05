-- Account-level cash flow classification and a branch-scoped cash flow statement.
alter table public.chart_of_accounts
  add column if not exists cash_flow_category text not null default 'unclassified';

alter table public.chart_of_accounts
  drop constraint if exists chart_of_accounts_cash_flow_category_check;
alter table public.chart_of_accounts
  add constraint chart_of_accounts_cash_flow_category_check
  check (cash_flow_category in ('operating','investing','financing','unclassified','excluded'));

create or replace function public.accounting_set_cash_flow_category(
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

revoke all on function public.accounting_set_cash_flow_category(uuid,uuid,text) from public,anon;
grant execute on function public.accounting_set_cash_flow_category(uuid,uuid,text) to authenticated;

create or replace function public.accounting_cash_flow_statement(
  p_branch_id uuid,
  p_start_date date,
  p_end_date date
)
returns table(
  account_id uuid,
  account_code text,
  account_name_ar text,
  account_name_en text,
  cash_flow_category text,
  cash_inflow numeric,
  cash_outflow numeric,
  net_cash_flow numeric,
  base_currency text
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  v_org uuid;
  v_currency text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if p_branch_id is null or p_start_date is null or p_end_date is null or p_end_date<p_start_date then
    raise exception 'A valid branch and date range are required' using errcode='22023';
  end if;
  select b.organization_id,o.base_currency into v_org,v_currency
  from public.branches b join public.organizations o on o.id=b.organization_id
  where b.id=p_branch_id;
  if v_org is null then raise exception 'Branch not found' using errcode='P0002'; end if;
  if not private.has_permission('reports.view',p_branch_id)
     and not private.has_permission('accounting.view',p_branch_id) then
    raise exception 'Cash flow report permission required' using errcode='42501';
  end if;

  return query
  with cash_accounts as (
    select cb.gl_account_id as account_id
    from public.cash_boxes cb
    where cb.branch_id=p_branch_id and cb.is_active
    union
    select ba.gl_account_id
    from public.bank_accounts ba
    where ba.branch_id=p_branch_id and ba.is_active
  ),
  cash_journals as (
    select distinct j.id
    from public.journals j
    join public.journal_lines cl on cl.journal_id=j.id
    join cash_accounts ca on ca.account_id=cl.account_id
    where j.organization_id=v_org and j.branch_id=p_branch_id
      and j.status='posted' and j.journal_date between p_start_date and p_end_date
      and cl.debit<>cl.credit
  )
  select
    a.id,
    a.account_code,
    a.name_ar,
    a.name_en,
    a.cash_flow_category,
    coalesce(sum(greatest(jl.credit-jl.debit,0)),0),
    coalesce(sum(greatest(jl.debit-jl.credit,0)),0),
    coalesce(sum(jl.credit-jl.debit),0),
    v_currency
  from cash_journals cj
  join public.journals j on j.id=cj.id
  join public.journal_lines jl on jl.journal_id=j.id
  join public.chart_of_accounts a on a.id=jl.account_id and a.organization_id=v_org
  where not exists(select 1 from cash_accounts ca where ca.account_id=jl.account_id)
  group by a.id,a.account_code,a.name_ar,a.name_en,a.cash_flow_category
  order by case a.cash_flow_category
    when 'operating' then 1 when 'investing' then 2 when 'financing' then 3
    when 'unclassified' then 4 else 5 end,a.account_code;
end;
$function$;

revoke all on function public.accounting_cash_flow_statement(uuid,date,date) from public,anon;
grant execute on function public.accounting_cash_flow_statement(uuid,date,date) to authenticated;

comment on function public.accounting_cash_flow_statement(uuid,date,date) is
'Direct cash flow report derived from posted journal lines affecting active branch cash/bank GL accounts; counterparty accounts are classified as operating, investing, financing, unclassified or excluded.';
