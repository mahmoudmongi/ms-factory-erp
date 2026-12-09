-- Allow repeated rework/reinspection cycles without rewriting prior inspections.
-- Each new rework order remains tied to the immediately preceding finalized inspection.
create or replace function private.finalize_quality_inspection_impl(
  p_id uuid,
  p_accepted numeric,
  p_rework numeric,
  p_scrapped numeric,
  p_reason text
) returns void
language plpgsql
security definer
set search_path=public,private,pg_temp
as $$
declare
  i public.quality_inspections%rowtype;
  v_rw uuid;
  v_no text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  select * into i
  from public.quality_inspections
  where id=p_id
  for update;

  if not found then
    raise exception 'Inspection not found' using errcode='P0002';
  end if;

  if not private.has_permission(
    case when i.source_type='production_order' then 'production.manage' else 'subcontracting.manage' end,
    i.branch_id
  ) then
    raise exception 'Permission denied' using errcode='42501';
  end if;

  if i.status<>'draft' then
    raise exception 'Only draft inspections can be finalized' using errcode='22023';
  end if;

  if p_accepted is null or p_rework is null or p_scrapped is null
     or p_accepted<0 or p_rework<0 or p_scrapped<0
     or p_accepted+p_rework+p_scrapped<>i.presented_quantity then
    raise exception 'Accepted, rework and scrapped quantities must exactly reconcile presented quantity %',
      i.presented_quantity using errcode='23514';
  end if;

  -- Reinspection may itself produce a new rework disposition.
  -- The next rework order is linked to this inspection, creating an immutable chain.
  if p_accepted>0 then
    insert into public.quality_dispositions(inspection_id,decision,quantity,reason,created_by)
    values(p_id,'accepted',p_accepted,p_reason,auth.uid());
  end if;

  if p_rework>0 then
    insert into public.quality_dispositions(inspection_id,decision,quantity,reason,created_by)
    values(p_id,'rework',p_rework,p_reason,auth.uid());
  end if;

  if p_scrapped>0 then
    insert into public.quality_dispositions(inspection_id,decision,quantity,reason,created_by)
    values(p_id,'scrapped',p_scrapped,p_reason,auth.uid());
  end if;

  update public.quality_inspections
  set status='finalized'
  where id=p_id;

  if p_rework>0 then
    v_no:='RW-'||to_char(current_date,'YYYYMMDD')||'-'||
      upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));

    insert into public.production_rework_orders(
      organization_id,branch_id,source_type,source_id,source_inspection_id,
      source_disposition_id,rework_number,rework_quantity,created_by
    )
    select i.organization_id,i.branch_id,i.source_type,i.source_id,p_id,d.id,
      v_no,p_rework,auth.uid()
    from public.quality_dispositions d
    where d.inspection_id=p_id and d.decision='rework'
    returning id into v_rw;
  end if;

  insert into public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data
  )
  values(
    i.organization_id,i.branch_id,auth.uid(),'quality.inspection.finalized',
    'quality_inspections',p_id,jsonb_build_object('status','draft'),
    jsonb_build_object(
      'status','finalized','accepted',p_accepted,'rework',p_rework,
      'scrapped',p_scrapped,'rework_order_id',v_rw,
      'inspection_type',i.inspection_type,
      'previous_inspection_id',i.previous_inspection_id
    )
  );
end
$$;

revoke all on function private.finalize_quality_inspection_impl(uuid,numeric,numeric,numeric,text)
  from public,anon,authenticated;
