-- Management report by cost center, including unallocated journal lines.
create or replace function public.accounting_cost_center_statement(
  p_branch_id uuid,
  p_start_date date,
  p_end_date date
)
returns table(
  cost_center_id uuid,
  cost_center_code text,
  cost_center_name_ar text,
  cost_center_name_en text,
  total_debit numeric,
  total_credit numeric,
  revenue_credit numeric,
  operating_cost_debit numeric,
  net_result numeric,
  base_currency text,
  is_unallocated boolean
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  v_organization_id uuid;
  v_base_currency text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if p_branch_id is null or p_start_date is null or p_end_date is null or p_end_date < p_start_date then
    raise exception 'A valid branch and date range are required' using errcode='22023';
  end if;

  select b.organization_id,o.base_currency
  into v_organization_id,v_base_currency
  from public.branches b
  join public.organizations o on o.id=b.organization_id
  where b.id=p_branch_id;
  if v_organization_id is null then
    raise exception 'Branch not found' using errcode='P0002';
  end if;
  if not private.has_permission('reports.view',p_branch_id)
     and not private.has_permission('accounting.view',p_branch_id) then
    raise exception 'Cost center report permission required' using errcode='42501';
  end if;

  return query
  select
    cc.id,
    coalesce(cc.code,'UNALLOCATED'),
    coalesce(cc.name_ar,'غير موزع'),
    coalesce(cc.name_en,'Unallocated'),
    coalesce(sum(jl.debit),0),
    coalesce(sum(jl.credit),0),
    coalesce(sum(case when a.account_type='revenue' then jl.credit-jl.debit else 0 end),0),
    coalesce(sum(case when a.account_type in ('expense','cost_of_sales') then jl.debit-jl.credit else 0 end),0),
    coalesce(sum(case when a.account_type='revenue' then jl.credit-jl.debit
                      when a.account_type in ('expense','cost_of_sales') then -(jl.debit-jl.credit)
                      else 0 end),0),
    v_base_currency,
    cc.id is null
  from public.journals j
  join public.journal_lines jl on jl.journal_id=j.id
  join public.chart_of_accounts a on a.id=jl.account_id
  left join public.cost_centers cc on cc.id=jl.cost_center_id
  where j.organization_id=v_organization_id
    and j.branch_id=p_branch_id
    and j.status='posted'
    and j.journal_date between p_start_date and p_end_date
  group by cc.id,cc.code,cc.name_ar,cc.name_en
  order by coalesce(cc.code,'UNALLOCATED');
end;
$function$;

revoke all on function public.accounting_cost_center_statement(uuid,date,date) from public,anon;
grant execute on function public.accounting_cost_center_statement(uuid,date,date) to authenticated;

comment on function public.accounting_cost_center_statement(uuid,date,date) is
'Branch-scoped management report by cost center for posted journals, including revenue, operating costs, net result and unallocated lines in base currency.';
