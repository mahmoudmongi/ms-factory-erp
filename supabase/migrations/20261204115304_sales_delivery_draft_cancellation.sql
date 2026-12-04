-- Allow abandoned delivery drafts to be cancelled without stock impact or order reservation.
alter table public.sales_deliveries drop constraint if exists sales_deliveries_status_check;
alter table public.sales_deliveries add constraint sales_deliveries_status_check check(status in ('draft','posted','cancelled'));
drop trigger if exists apply_sales_delivery_posting on public.sales_deliveries;
create trigger apply_sales_delivery_posting after update of status on public.sales_deliveries
for each row when(old.status='draft' and new.status='posted')
execute function private.apply_sales_delivery_posting();

create or replace function private.cancel_sales_delivery_impl(p_delivery_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_delivery public.sales_deliveries%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_delivery from public.sales_deliveries where id=p_delivery_id for update;
 if not found then raise exception 'Delivery not found' using errcode='P0002'; end if;
 if not private.has_permission('sales.create',v_delivery.branch_id) then
  raise exception 'You do not have permission to cancel this delivery' using errcode='42501'; end if;
 if v_delivery.status<>'draft' then raise exception 'Only draft deliveries can be cancelled' using errcode='22023'; end if;
 update public.sales_deliveries set status='cancelled' where id=p_delivery_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_delivery.organization_id,v_delivery.branch_id,auth.uid(),'sales_delivery.cancelled','sales_deliveries',p_delivery_id,
 jsonb_build_object('status','draft'),jsonb_build_object('status','cancelled'));
end $$;
create or replace function public.cancel_sales_delivery(p_delivery_id uuid)
returns void language sql set search_path=public,private,pg_temp as $$
 select private.cancel_sales_delivery_impl(p_delivery_id);
$$;
revoke all on function private.cancel_sales_delivery_impl(uuid) from public,anon;
grant execute on function private.cancel_sales_delivery_impl(uuid) to authenticated;
revoke all on function public.cancel_sales_delivery(uuid) from public,anon;
grant execute on function public.cancel_sales_delivery(uuid) to authenticated;
