-- Audited reopening of a closed financial period.
create or replace function private.reopen_financial_period_impl(p_period_id uuid,p_reason text)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_period public.financial_periods%rowtype;
  v_reason text := nullif(trim(coalesce(p_reason,'')),'');
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if v_reason is null or length(v_reason)<10 then
    raise exception 'A reopening reason of at least 10 characters is required' using errcode='22023';
  end if;
  select * into v_period
  from public.financial_periods
  where id=p_period_id
  for update;
  if not found then
    raise exception 'Financial period not found' using errcode='P0002';
  end if;
  if not private.has_org_permission(array['settings.manage']::text[],v_period.organization_id) then
    raise exception 'You do not have permission to reopen financial periods' using errcode='42501';
  end if;
  if v_period.status<>'closed' then
    raise exception 'Only closed periods can be reopened' using errcode='22023';
  end if;
  if exists (
    select 1 from public.financial_periods p
    where p.organization_id=v_period.organization_id
      and p.id<>v_period.id
      and p.status='open'
      and daterange(p.start_date,p.end_date,'[]') && daterange(v_period.start_date,v_period.end_date,'[]')
  ) then
    raise exception 'Another open financial period overlaps this period' using errcode='23P01';
  end if;
  update public.financial_periods
  set status='open',closed_by=null,closed_at=null
  where id=p_period_id;
  insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(
    v_period.organization_id,auth.uid(),'financial_period.reopened','financial_periods',p_period_id,
    jsonb_build_object('status','closed','closed_by',v_period.closed_by,'closed_at',v_period.closed_at),
    jsonb_build_object('status','open','reason',v_reason,'reopened_at',now())
  );
end;
$$;

revoke all on function private.reopen_financial_period_impl(uuid,text) from public,anon,authenticated;

create or replace function public.reopen_financial_period(p_period_id uuid,p_reason text)
returns void
language sql
security definer
set search_path = public, private, pg_temp
as $$
  select private.reopen_financial_period_impl(p_period_id,p_reason);
$$;
revoke all on function public.reopen_financial_period(uuid,text) from public,anon;
grant execute on function public.reopen_financial_period(uuid,text) to authenticated;
