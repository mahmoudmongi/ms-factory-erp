
create or replace function private.cancel_stock_count_impl(p_stock_count_id uuid)
returns void language plpgsql security definer set search_path='' as $function$
declare v_count public.stock_counts%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_count from public.stock_counts where id=p_stock_count_id for update;
 if not found then raise exception 'Stock count not found' using errcode='P0002'; end if;
 if v_count.status<>'counting' then raise exception 'Only an active count can be cancelled' using errcode='22023'; end if;
 if not private.has_permission('inventory.adjust',v_count.branch_id) then raise exception 'Inventory adjustment permission required' using errcode='42501'; end if;
 update public.stock_counts set status='cancelled' where id=v_count.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_count.organization_id,v_count.branch_id,auth.uid(),'inventory.stock_count.cancelled','stock_counts',v_count.id,jsonb_build_object('status','cancelled'));
end;$function$;
create or replace function public.cancel_stock_count(p_stock_count_id uuid)
returns void language sql set search_path='public','private','pg_temp' as $function$ select private.cancel_stock_count_impl($1); $function$;
revoke all on function private.cancel_stock_count_impl(uuid) from public,anon;
grant execute on function private.cancel_stock_count_impl(uuid) to authenticated;
revoke all on function public.cancel_stock_count(uuid) from public,anon;
grant execute on function public.cancel_stock_count(uuid) to authenticated;
