create or replace function public.post_fixed_asset_depreciation_batch(p_branch_id uuid,p_period_start date)
returns integer language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_asset record;v_count integer:=0;v_end date;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 if not private.has_permission('accounting.journal.create',p_branch_id)
 or not private.has_permission('accounting.journal.post',p_branch_id) then
  raise exception 'You need journal create and post permissions to run depreciation' using errcode='42501';
 end if;
 if p_period_start is null or p_period_start<>date_trunc('month',p_period_start)::date then
  raise exception 'Depreciation period must be the first day of a month' using errcode='22023';
 end if;
 v_end:=(p_period_start+interval '1 month - 1 day')::date;
 if v_end>current_date then raise exception 'Future depreciation periods cannot be posted' using errcode='22023';end if;
 perform 1 from public.branches b where b.id=p_branch_id and b.is_active for share;
 if not found then raise exception 'Branch not found or inactive' using errcode='P0002';end if;
 for v_asset in
  select a.id from public.fixed_assets a
  where a.branch_id=p_branch_id and a.status='active'
   and date_trunc('month',a.in_service_date)::date<=p_period_start
   and not exists(select 1 from public.fixed_asset_depreciations d where d.asset_id=a.id and d.period_start=p_period_start)
  order by a.asset_code
  for update
 loop
  perform public.post_fixed_asset_depreciation(v_asset.id,p_period_start);
  v_count:=v_count+1;
 end loop;
 return v_count;
end $$;
revoke all on function public.post_fixed_asset_depreciation_batch(uuid,date) from public,anon;
grant execute on function public.post_fixed_asset_depreciation_batch(uuid,date) to authenticated;
