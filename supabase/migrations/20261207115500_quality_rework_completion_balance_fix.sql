create or replace function private.complete_quality_rework_impl(p_id uuid,p_notes text)
returns void language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare rw public.production_rework_orders%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into rw from public.production_rework_orders where id=p_id for update;
 if not found then raise exception 'Rework order not found' using errcode='P0002'; end if;
 if not private.has_permission(case when rw.source_type='production_order' then 'production.manage' else 'subcontracting.manage' end,rw.branch_id)
   or not private.has_permission('inventory.move',rw.branch_id) then raise exception 'Permission denied' using errcode='42501'; end if;
 if rw.status not in ('open','in_progress') then raise exception 'Rework order is not open' using errcode='22023'; end if;
 if exists(
  select 1
  from (
   select product_id,variant_id,
    sum(quantity) filter(where movement_type='issued') as issued_quantity,
    sum(quantity) filter(where movement_type in ('returned','consumed','waste')) as accounted_quantity
   from public.quality_rework_material_transactions
   where rework_order_id=rw.id
   group by product_id,variant_id
  ) balances
  where coalesce(balances.issued_quantity,0)>coalesce(balances.accounted_quantity,0)
 ) then raise exception 'Rework materials must be consumed, returned or written off before completion' using errcode='23514'; end if;
 update public.production_rework_orders set status='completed',completed_quantity=rework_quantity,completed_at=now(),completion_notes=p_notes where id=p_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(rw.organization_id,rw.branch_id,auth.uid(),'quality.rework.completed','production_rework_orders',p_id,
  jsonb_build_object('status',rw.status),jsonb_build_object('status','completed','completed_quantity',rw.rework_quantity,
   'additional_cost_base',rw.additional_cost_base,'requires_reinspection',true));
end $$;
revoke all on function private.complete_quality_rework_impl(uuid,text) from public,anon,authenticated;
