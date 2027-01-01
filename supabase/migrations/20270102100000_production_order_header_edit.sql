-- Edit a production order's own header (planned start/end, notes, and — while it is still a
-- draft — its number). The plan quantity, the per-piece cost, the material lines and the
-- actual consumption already have their own audited RPCs; this one closes the remaining gap so
-- that everything a user typed when creating the order can be corrected afterwards.
create or replace function private.edit_production_order_header_impl(
  p_order_id uuid,
  p_planned_start date,
  p_planned_end date,
  p_notes text,
  p_order_number text,
  p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_order public.production_orders%rowtype;
  v_number text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if nullif(trim(p_reason), '') is null or length(trim(p_reason)) > 500 then
    raise exception 'A reason for editing the production order is required' using errcode = '22023';
  end if;

  select * into v_order from public.production_orders where id = p_order_id for update;
  if not found then
    raise exception 'Production order not found' using errcode = 'P0002';
  end if;
  if not private.has_permission('production.manage', v_order.branch_id) then
    raise exception 'You do not have permission to edit production orders' using errcode = '42501';
  end if;
  if v_order.status in ('completed', 'cancelled') then
    raise exception 'A completed or cancelled production order cannot be edited' using errcode = '22023';
  end if;
  if p_planned_start is not null and p_planned_end is not null and p_planned_start > p_planned_end then
    raise exception 'The planned start date cannot be after the planned end date' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_notes, ''))) > 1000 then
    raise exception 'Production order notes cannot exceed 1000 characters' using errcode = '22023';
  end if;

  v_number := nullif(upper(btrim(coalesce(p_order_number, ''))), '');
  if v_number is not null and v_number <> v_order.order_number then
    if v_order.status <> 'draft' then
      raise exception 'The order number can only be changed while the order is a draft' using errcode = '22023';
    end if;
    if exists (select 1 from public.production_orders o
               where o.organization_id = v_order.organization_id and o.order_number = v_number and o.id <> p_order_id) then
      raise exception 'Production order number % already exists', v_number using errcode = '23505';
    end if;
  end if;

  update public.production_orders
  set planned_start = p_planned_start,
      planned_end = p_planned_end,
      notes = nullif(btrim(coalesce(p_notes, '')), ''),
      order_number = coalesce(v_number, order_number)
  where id = p_order_id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (
    v_order.organization_id, v_order.branch_id, auth.uid(),
    'production_order.header_edited', 'production_orders', p_order_id,
    jsonb_build_object(
      'order_number', v_order.order_number,
      'planned_start', v_order.planned_start,
      'planned_end', v_order.planned_end,
      'notes', v_order.notes
    ),
    jsonb_build_object(
      'order_number', coalesce(v_number, v_order.order_number),
      'planned_start', p_planned_start,
      'planned_end', p_planned_end,
      'notes', nullif(btrim(coalesce(p_notes, '')), ''),
      'reason', trim(p_reason)
    )
  );
end;
$function$;

create or replace function public.edit_production_order_header(
  p_order_id uuid, p_planned_start date, p_planned_end date, p_notes text, p_order_number text, p_reason text
) returns void
language sql security invoker set search_path = ''
as $function$
  select private.edit_production_order_header_impl($1, $2, $3, $4, $5, $6);
$function$;

revoke all on function private.edit_production_order_header_impl(uuid, date, date, text, text, text) from public, anon;
revoke all on function private.edit_production_order_header_impl(uuid, date, date, text, text, text) from authenticated;
grant execute on function private.edit_production_order_header_impl(uuid, date, date, text, text, text) to authenticated;
revoke all on function public.edit_production_order_header(uuid, date, date, text, text, text) from public, anon;
revoke all on function public.edit_production_order_header(uuid, date, date, text, text, text) from authenticated;
grant execute on function public.edit_production_order_header(uuid, date, date, text, text, text) to authenticated;
