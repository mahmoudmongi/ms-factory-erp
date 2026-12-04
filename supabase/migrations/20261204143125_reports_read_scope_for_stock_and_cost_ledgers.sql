
drop policy if exists production_costs_select on public.production_cost_entries;
create policy production_costs_select on public.production_cost_entries for select to authenticated
using(exists(select 1 from public.production_orders o where o.id=production_cost_entries.production_order_id and private.has_any_permission(array['production.view','production.manage','accounting.view','reports.view'],o.branch_id)));
drop policy if exists stock_counts_select on public.stock_counts;
create policy stock_counts_select on public.stock_counts for select to authenticated
using(private.has_any_permission(array['inventory.view','reports.view'],branch_id));
drop policy if exists stock_count_lines_select on public.stock_count_lines;
create policy stock_count_lines_select on public.stock_count_lines for select to authenticated
using(exists(select 1 from public.stock_counts c where c.id=stock_count_lines.stock_count_id and private.has_any_permission(array['inventory.view','reports.view'],c.branch_id)));
drop policy if exists stock_transfers_select on public.stock_transfers;
create policy stock_transfers_select on public.stock_transfers for select to authenticated
using(private.has_any_permission(array['inventory.view','reports.view'],branch_id));
drop policy if exists stock_transfer_lines_select on public.stock_transfer_lines;
create policy stock_transfer_lines_select on public.stock_transfer_lines for select to authenticated
using(exists(select 1 from public.stock_transfers t where t.id=stock_transfer_lines.transfer_id and private.has_any_permission(array['inventory.view','reports.view'],t.branch_id)));
