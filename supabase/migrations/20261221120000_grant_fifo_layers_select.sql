-- inventory_fifo_aging is SECURITY INVOKER and reads stock_cost_layers.
-- The layer table had RLS but no table-level SELECT grant, so authenticated
-- users received 42501 instead of the FIFO aging rows.
grant select on public.stock_cost_layers to authenticated;
revoke all on public.stock_cost_layers from anon;
