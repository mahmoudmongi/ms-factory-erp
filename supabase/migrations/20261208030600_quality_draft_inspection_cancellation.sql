create or replace function private.cancel_quality_inspection_impl(p_inspection_id uuid,p_reason text)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare i public.quality_inspections%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into i from public.quality_inspections where id=p_inspection_id for update;
 if not found then raise exception 'Quality inspection not found' using errcode='P0002'; end if;
 if not private.has_permission(case when i.source_type='production_order' then 'production.manage' else 'subcontracting.manage' end,i.branch_id) then raise exception 'Permission denied' using errcode='42501'; end if;
 if i.status<>'draft' then raise exception 'Only draft inspections can be cancelled' using errcode='22023'; end if;
 update public.quality_inspections set status='cancelled',notes=concat_ws(E'\n',notes,'Cancelled: '||coalesce(nullif(trim(p_reason),''),'No reason supplied')) where id=p_inspection_id;
 if i.rework_order_id is not null then update public.production_rework_orders set reinspection_id=null where id=i.rework_order_id and reinspection_id=p_inspection_id; end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(i.organization_id,i.branch_id,auth.uid(),'quality.inspection.cancelled','quality_inspections',p_inspection_id,jsonb_build_object('status','draft'),jsonb_build_object('status','cancelled','reason',p_reason));
end $$;
create or replace function public.cancel_quality_inspection(p_inspection_id uuid,p_reason text default null)
returns void language sql set search_path=public,private,pg_temp as $$ select private.cancel_quality_inspection_impl(p_inspection_id,p_reason); $$;
revoke all on function private.cancel_quality_inspection_impl(uuid,text) from public,anon,authenticated;
grant execute on function private.cancel_quality_inspection_impl(uuid,text) to authenticated;
revoke all on function public.cancel_quality_inspection(uuid,text) from public,anon;
grant execute on function public.cancel_quality_inspection(uuid,text) to authenticated;