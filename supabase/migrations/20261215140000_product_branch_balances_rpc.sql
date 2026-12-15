-- product_branch_balances: per-product on-hand quantity for one branch,
-- optionally restricted to a product id set. Replaces chunked
-- inventory_valuation reads whose only purpose on the products page is the
-- quantity_on_hand sum per product: the valuation view aggregates the whole
-- movement history (plus FIFO layers) before the product filter can apply,
-- while here the branch + product predicates filter stock_movements first
-- (index-only via stock_movements_avail_idx / fifo ledger indexes).
-- Quantity definition is identical to inventory_valuation
-- (sum(quantity_in - quantity_out), service products excluded).
-- Parity is asserted in tests/db/product-balances-rpc.test.mjs.

create or replace function public.product_branch_balances(
  p_branch_id uuid,
  p_product_ids uuid[] default null
)
returns table(
  product_id uuid,
  quantity_on_hand numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['products.view','products.manage','inventory.view','warehouses.view','reports.view','dashboard.view'], p_branch_id) then
    raise exception 'Product balances permission required' using errcode = '42501';
  end if;

  return query
  select sm.product_id, coalesce(sum(sm.quantity_in - sm.quantity_out), 0) as quantity_on_hand
  from public.stock_movements sm
  join public.products p
    on p.id = sm.product_id and p.product_kind <> 'service'
  where sm.branch_id = p_branch_id
    and (p_product_ids is null or sm.product_id = any (p_product_ids))
  group by sm.product_id;
end;
$function$;

revoke all on function public.product_branch_balances(uuid,uuid[]) from public, anon;
grant execute on function public.product_branch_balances(uuid,uuid[]) to authenticated;
