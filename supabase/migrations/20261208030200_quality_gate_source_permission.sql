create or replace function private.quality_inspection_for_receipt(p_source_type text,p_source_id uuid,p_received numeric,p_accepted numeric,p_scrapped numeric)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_id uuid;v_count integer;v_branch uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_source_type='production_order' then
  select branch_id into v_branch from public.production_orders where id=p_source_id;
  if not found or not private.has_permission('production.manage',v_branch) then raise exception 'Production order not found or permission denied' using errcode='42501'; end if;
 elsif p_source_type='subcontract_job' then
  select branch_id into v_branch from public.subcontract_jobs where id=p_source_id;
  if not found or not private.has_permission('subcontracting.manage',v_branch) then raise exception 'Subcontract job not found or permission denied' using errcode='42501'; end if;
 else raise exception 'Unsupported quality source' using errcode='22023'; end if;
 if p_received is null or p_accepted is null or p_scrapped is null or p_received<=0 or p_accepted<0 or p_scrapped<0 or p_accepted+p_scrapped<>p_received then raise exception 'Receipt quantities do not reconcile' using errcode='23514'; end if;
 select count(*),(array_agg(i.id order by i.inspected_at desc))[1] into v_count,v_id
 from public.quality_inspections i where i.source_type=p_source_type and i.source_id=p_source_id and i.status='finalized'
 and not exists(select 1 from public.quality_receipt_links l where l.inspection_id=i.id)
 and coalesce((select sum(d.quantity) from public.quality_dispositions d where d.inspection_id=i.id and d.decision='accepted'),0)=p_accepted
 and coalesce((select sum(d.quantity) from public.quality_dispositions d where d.inspection_id=i.id and d.decision='scrapped'),0)=p_scrapped;
 if v_count=0 then raise exception 'A finalized quality inspection matching accepted and scrapped quantities is required before stock receipt' using errcode='23514'; end if;
 if v_count>1 then raise exception 'More than one matching inspection exists; resolve batch ambiguity' using errcode='23514'; end if;
 perform 1 from public.quality_inspections where id=v_id for update;
 return v_id;
end $$;