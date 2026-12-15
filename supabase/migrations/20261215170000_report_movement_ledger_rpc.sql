-- report_movement_ledger: movement rows with product/warehouse names joined
-- server-side. Replaces three client downloads (all branch movements in
-- range + all products + all warehouses) and browser-side joins/maps.
-- Row values replicate the previous client mapping exactly:
-- value = (quantity_in - quantity_out) * unit_cost. Client pages through
-- the result with fetchAllRpc (1000-row PostgREST pages), so no silent
-- truncation. Parity is asserted in tests/db/report-aggregates.test.mjs.

create or replace function public.report_movement_ledger(
  p_branch_id uuid,
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table(
  id uuid,
  movement_date timestamptz,
  movement_type text,
  quantity_in numeric,
  quantity_out numeric,
  product_id uuid,
  sku text,
  product_name_ar text,
  product_name_en text,
  warehouse_id uuid,
  warehouse_name_ar text,
  warehouse_name_en text,
  unit_cost numeric,
  value_base numeric
)
language plpgsql stable security invoker set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null then raise exception 'A valid branch is required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','inventory.view','warehouses.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  select sm.id,
         sm.movement_date,
         sm.movement_type::text,
         sm.quantity_in,
         sm.quantity_out,
         sm.product_id,
         p.sku::text,
         p.name_ar,
         p.name_en,
         sm.warehouse_id,
         w.name_ar,
         w.name_en,
         sm.unit_cost,
         (sm.quantity_in - sm.quantity_out) * sm.unit_cost as value_base
  from public.stock_movements sm
  left join public.products p on p.id = sm.product_id
  left join public.warehouses w on w.id = sm.warehouse_id
  where sm.branch_id = p_branch_id
    and (p_from is null or sm.movement_date >= p_from)
    and (p_to is null or sm.movement_date <= p_to)
  order by sm.movement_date desc, sm.id desc;
end;
$function$;

revoke all on function public.report_movement_ledger(uuid,timestamptz,timestamptz) from public, anon;
grant execute on function public.report_movement_ledger(uuid,timestamptz,timestamptz) to authenticated;
