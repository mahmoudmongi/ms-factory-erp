-- Serialize period creation per organization to prevent concurrent overlapping ranges.
create or replace function private.create_financial_period_impl(p_organization_id uuid,p_period_code text,p_start_date date,p_end_date date)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_org_permission(array['settings.manage'],p_organization_id) then raise exception 'You do not have permission to manage financial periods' using errcode='42501'; end if;
 if nullif(trim(p_period_code),'') is null or p_start_date is null or p_end_date is null or p_start_date>p_end_date then raise exception 'Financial period code and date range are invalid' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':financial-periods',0));
 if exists(select 1 from public.financial_periods fp where fp.organization_id=p_organization_id
  and daterange(fp.start_date,fp.end_date,'[]') && daterange(p_start_date,p_end_date,'[]')) then raise exception 'Financial period overlaps an existing period' using errcode='23505'; end if;
 insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
 values(p_organization_id,upper(trim(p_period_code)),p_start_date,p_end_date,'open') returning id into v_id;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,auth.uid(),'financial_period.created','financial_periods',v_id,
 jsonb_build_object('period_code',upper(trim(p_period_code)),'start_date',p_start_date,'end_date',p_end_date,'status','open'));
 return v_id;
end $$;
