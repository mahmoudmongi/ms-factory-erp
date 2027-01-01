-- Colour flow reconciliation: the flow report shows only the named buckets (purchased, received
-- from production, sold, consumed, returned), so an adjustment, write-off or transfer that lands on
-- a colour left the columns adding up to a different number than the net movement. This adds an
-- explicit `other` bucket defined as the remainder, so the columns always sum to `net` exactly.
create or replace function public.report_color_display(
  p_branch_id uuid, p_kind text, p_from date, p_to date, p_as_of date, p_currency text
) returns table(rows jsonb, metrics jsonb)
language plpgsql stable security invoker set search_path = ''
as $function$
declare
  v_use_layers boolean := coalesce(p_as_of, current_date) >= current_date;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null then raise exception 'A valid branch is required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','inventory.view','warehouses.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;

  if p_kind = 'colorBalances' then
    return query
    with balance as materialized (
      select
        sm.warehouse_id,
        sm.product_id,
        pv.color_id,
        coalesce(c.name_ar, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_ar,
        coalesce(c.name_en, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_en,
        c.hex_code,
        case
          when pv.color_id is not null then 'catalog'
          when nullif(btrim(coalesce(pv.color_code, '')), '') is not null then 'legacy_text'
          else 'unclassified'
        end as color_source,
        sum(sm.quantity_in - sm.quantity_out) as quantity,
        sum((sm.quantity_in - sm.quantity_out) * sm.unit_cost) as movement_value,
        max(sm.movement_date) as last_movement_date
      from public.stock_movements sm
      left join public.product_variants pv on pv.id = sm.variant_id
      left join public.colors c on c.id = pv.color_id
      where sm.branch_id = p_branch_id
        and (p_as_of is null or sm.movement_date < (p_as_of::timestamptz + interval '1 day'))
      group by sm.warehouse_id, sm.product_id, pv.color_id,
        coalesce(c.name_ar, nullif(btrim(coalesce(pv.color_code, '')), '')),
        coalesce(c.name_en, nullif(btrim(coalesce(pv.color_code, '')), '')),
        c.hex_code,
        case
          when pv.color_id is not null then 'catalog'
          when nullif(btrim(coalesce(pv.color_code, '')), '') is not null then 'legacy_text'
          else 'unclassified'
        end
    ), layer_value as materialized (
      select
        l.warehouse_id,
        l.product_id,
        pv.color_id,
        coalesce(c.name_ar, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_ar,
        coalesce(c.name_en, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_en,
        case
          when pv.color_id is not null then 'catalog'
          when nullif(btrim(coalesce(pv.color_code, '')), '') is not null then 'legacy_text'
          else 'unclassified'
        end as color_source,
        sum(l.quantity_remaining * l.unit_cost) as value
      from public.stock_cost_layers l
      left join public.product_variants pv on pv.id = l.variant_id
      left join public.colors c on c.id = pv.color_id
      where l.branch_id = p_branch_id and l.quantity_remaining > 0
      group by l.warehouse_id, l.product_id, pv.color_id,
        coalesce(c.name_ar, nullif(btrim(coalesce(pv.color_code, '')), '')),
        coalesce(c.name_en, nullif(btrim(coalesce(pv.color_code, '')), '')),
        case
          when pv.color_id is not null then 'catalog'
          when nullif(btrim(coalesce(pv.color_code, '')), '') is not null then 'legacy_text'
          else 'unclassified'
        end
    ), valued as (
      select b.*,
        case when v_use_layers then coalesce(lv.value, 0) else coalesce(b.movement_value, 0) end as value
      from balance b
      left join layer_value lv
        on lv.warehouse_id = b.warehouse_id
       and lv.product_id = b.product_id
       and lv.color_id is not distinct from b.color_id
       and lv.color_name_ar is not distinct from b.color_name_ar
       and lv.color_name_en is not distinct from b.color_name_en
       and lv.color_source = b.color_source
    ), shaped as (
      select v.*, p.sku, p.name_ar as product_name_ar, p.name_en as product_name_en,
             w.code as warehouse_code, w.name_ar as warehouse_name_ar, w.name_en as warehouse_name_en
      from valued v
      join public.products p on p.id = v.product_id
      join public.warehouses w on w.id = v.warehouse_id
      where abs(v.quantity) >= 0.000001 or abs(v.value) >= 0.0001
    ), totals as (
      select count(*) as n, count(distinct product_id) as items,
             coalesce(sum(value), 0) as value, coalesce(sum(quantity), 0) as qty
      from shaped
    )
    select coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.product_id::text || '|' || s.warehouse_id::text || '|' || coalesce(s.color_id::text, s.color_name_ar, 'unclassified'),
        'product_id', s.product_id,
        'warehouse_id', s.warehouse_id,
        'sku', s.sku,
        'product_name_ar', s.product_name_ar,
        'product_name_en', s.product_name_en,
        'warehouse_name_ar', s.warehouse_name_ar,
        'warehouse_name_en', s.warehouse_name_en,
        'color_id', s.color_id,
        'color_name_ar', s.color_name_ar,
        'color_name_en', s.color_name_en,
        'hex_code', s.hex_code,
        'color_source', s.color_source,
        'quantity', s.quantity,
        'value', s.value,
        'last_movement_date', s.last_movement_date
      ) order by s.sku, s.warehouse_code, s.color_name_ar nulls last)
      from shaped s), '[]'::jsonb),
      jsonb_build_object('total', t.value, 'count', t.n,
        'average', coalesce(t.value / nullif(t.n, 0), 0), 'secondary', t.items)
    from totals t;

  elsif p_kind = 'colorFlow' then
    return query
    with scoped as materialized (
      select
        sm.product_id,
        sm.movement_type,
        sm.quantity_in,
        sm.quantity_out,
        pv.color_id,
        coalesce(c.name_ar, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_ar,
        coalesce(c.name_en, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_en,
        c.hex_code,
        case
          when pv.color_id is not null then 'catalog'
          when nullif(btrim(coalesce(pv.color_code, '')), '') is not null then 'legacy_text'
          else 'unclassified'
        end as color_source,
        (p_from is null or sm.movement_date >= p_from::timestamptz) as in_period
      from public.stock_movements sm
      left join public.product_variants pv on pv.id = sm.variant_id
      left join public.colors c on c.id = pv.color_id
      where sm.branch_id = p_branch_id
        and (p_to is null or sm.movement_date < (p_to::timestamptz + interval '1 day'))
    ), grouped as (
      select product_id, color_id, color_name_ar, color_name_en, hex_code, color_source,
        sum(case when in_period and movement_type in ('purchase_receipt','purchase_invoice') then quantity_in else 0 end) as purchased,
        sum(case when in_period and movement_type in ('production_receipt','subcontract_receipt','production_return','subcontract_return') then quantity_in else 0 end) as received,
        sum(case when in_period and movement_type in ('sales_issue','sales_invoice') then quantity_out else 0 end) as sold,
        sum(case when in_period and movement_type in ('production_issue','subcontract_sent') then quantity_out else 0 end) as consumed,
        sum(case when in_period and movement_type in ('sales_return','sales_return_in') then quantity_in
                 when in_period and movement_type in ('purchase_return','purchase_return_issue','purchase_return_out') then -quantity_out
                 else 0 end) as returned,
        sum(case when in_period then quantity_in - quantity_out else 0 end) as net,
        sum(quantity_in - quantity_out) as balance
      from scoped
      group by product_id, color_id, color_name_ar, color_name_en, hex_code, color_source
    ), bucketed as (
      select g.*,
        g.net - (g.purchased + g.received + g.returned - g.sold - g.consumed) as other
      from grouped g
    ), shaped as (
      select g.*, p.sku, p.name_ar as product_name_ar, p.name_en as product_name_en
      from bucketed g
      join public.products p on p.id = g.product_id
      where abs(g.net) >= 0.000001 or abs(g.balance) >= 0.000001
    ), totals as (
      select count(*) as n,
             coalesce(sum(purchased), 0) as purchased,
             coalesce(sum(received), 0) as received,
             coalesce(sum(sold), 0) as sold,
             coalesce(sum(consumed), 0) as consumed,
             coalesce(sum(net), 0) as net
      from shaped
    )
    select coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.product_id::text || '|' || coalesce(s.color_id::text, s.color_name_ar, 'unclassified'),
        'product_id', s.product_id,
        'sku', s.sku,
        'product_name_ar', s.product_name_ar,
        'product_name_en', s.product_name_en,
        'color_id', s.color_id,
        'color_name_ar', s.color_name_ar,
        'color_name_en', s.color_name_en,
        'hex_code', s.hex_code,
        'color_source', s.color_source,
        'purchased', s.purchased,
        'received', s.received,
        'sold', s.sold,
        'consumed', s.consumed,
        'returned', s.returned,
        'net', s.net,
        'other', s.other,
        'balance', s.balance
      ) order by s.sku, s.color_name_ar nulls last)
      from shaped s), '[]'::jsonb),
      jsonb_build_object('total', t.sold, 'count', t.n, 'average', t.consumed,
        'secondary', t.purchased, 'extra', t.net)
    from totals t;

  else
    raise exception 'Unsupported colour report kind' using errcode = '22023';
  end if;
end;
$function$;

revoke all on function public.report_color_display(uuid,text,date,date,date,text) from public, anon;
grant execute on function public.report_color_display(uuid,text,date,date,date,text) to authenticated;
