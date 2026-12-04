
create or replace function private.update_stock_count_line_impl(p_line_id uuid,p_counted_quantity numeric,p_unit_cost numeric default null,p_notes text default null)
returns void language plpgsql security definer set search_path='' as $function$
declare v_line public.stock_count_lines%rowtype;v_count public.stock_counts%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_line from public.stock_count_lines where id=p_line_id for update;
 if not found then raise exception 'Stock count line not found' using errcode='P0002'; end if;
 select * into v_count from public.stock_counts where id=v_line.stock_count_id for update;
 if v_count.status<>'counting' or not private.has_permission('inventory.adjust',v_count.branch_id) then raise exception 'Stock count is not editable or permission is missing' using errcode='42501'; end if;
 if p_counted_quantity is null or p_counted_quantity<0 or (p_unit_cost is not null and p_unit_cost<0) then raise exception 'Counted quantity and unit cost are invalid' using errcode='22023'; end if;
 update public.stock_count_lines set counted_quantity=p_counted_quantity,
  unit_cost=case when p_unit_cost is not null then p_unit_cost else v_line.unit_cost end,notes=nullif(trim(p_notes),'')
 where id=p_line_id;
end;$function$;
