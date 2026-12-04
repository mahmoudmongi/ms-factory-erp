-- Manage financial periods through privileged RPCs only; validate ranges and prevent closing with draft journals.
create or replace function private.create_financial_period_impl(p_organization_id uuid,p_period_code text,p_start_date date,p_end_date date)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_org_permission(array['settings.manage'],p_organization_id) then raise exception 'You do not have permission to manage financial periods' using errcode='42501'; end if;
 if nullif(trim(p_period_code),'') is null or p_start_date is null or p_end_date is null or p_start_date>p_end_date then raise exception 'Financial period code and date range are invalid' using errcode='22023'; end if;
 perform fp.id from public.financial_periods fp where fp.organization_id=p_organization_id
  and daterange(fp.start_date,fp.end_date,'[]') && daterange(p_start_date,p_end_date,'[]') for update;
 if exists(select 1 from public.financial_periods fp where fp.organization_id=p_organization_id
  and daterange(fp.start_date,fp.end_date,'[]') && daterange(p_start_date,p_end_date,'[]')) then raise exception 'Financial period overlaps an existing period' using errcode='23505'; end if;
 insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
 values(p_organization_id,upper(trim(p_period_code)),p_start_date,p_end_date,'open') returning id into v_id;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,auth.uid(),'financial_period.created','financial_periods',v_id,
 jsonb_build_object('period_code',upper(trim(p_period_code)),'start_date',p_start_date,'end_date',p_end_date,'status','open'));
 return v_id;
end $$;
create or replace function public.create_financial_period(p_organization_id uuid,p_period_code text,p_start_date date,p_end_date date)
returns uuid language sql set search_path=public,private,pg_temp as $$ select private.create_financial_period_impl(p_organization_id,p_period_code,p_start_date,p_end_date); $$;
create or replace function private.close_financial_period_impl(p_period_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_period public.financial_periods%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_period from public.financial_periods where id=p_period_id for update;
 if not found then raise exception 'Financial period not found' using errcode='P0002'; end if;
 if not private.has_org_permission(array['settings.manage'],v_period.organization_id) then raise exception 'You do not have permission to close financial periods' using errcode='42501'; end if;
 if v_period.status<>'open' then raise exception 'Only open periods can be closed' using errcode='22023'; end if;
 if exists(select 1 from public.journals j where j.organization_id=v_period.organization_id and j.journal_date between v_period.start_date and v_period.end_date and j.status='draft') then
  raise exception 'Period contains draft journals; post or resolve them before closing' using errcode='23514'; end if;
 update public.financial_periods set status='closed',closed_by=auth.uid(),closed_at=now() where id=p_period_id;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_period.organization_id,auth.uid(),'financial_period.closed','financial_periods',p_period_id,jsonb_build_object('status','open'),jsonb_build_object('status','closed'));
end $$;
create or replace function public.close_financial_period(p_period_id uuid)
returns void language sql set search_path=public,private,pg_temp as $$ select private.close_financial_period_impl(p_period_id); $$;
revoke all privileges on table public.financial_periods from public,anon,authenticated;
grant select on table public.financial_periods to authenticated;
revoke all on function private.create_financial_period_impl(uuid,text,date,date) from public,anon;
revoke all on function private.close_financial_period_impl(uuid) from public,anon;
grant execute on function private.create_financial_period_impl(uuid,text,date,date) to authenticated;
grant execute on function private.close_financial_period_impl(uuid) to authenticated;
revoke all on function public.create_financial_period(uuid,text,date,date) from public,anon;
revoke all on function public.close_financial_period(uuid) from public,anon;
grant execute on function public.create_financial_period(uuid,text,date,date) to authenticated;
grant execute on function public.close_financial_period(uuid) to authenticated;
