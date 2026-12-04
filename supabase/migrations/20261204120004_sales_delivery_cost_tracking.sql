create table public.sales_delivery_costs(
 sales_delivery_line_id uuid primary key references public.sales_delivery_lines(id),
 sales_delivery_id uuid not null references public.sales_deliveries(id),
 quantity numeric not null check(quantity>0),unit_cost numeric not null check(unit_cost>=0),
 total_cost numeric not null check(total_cost>=0),created_at timestamptz not null default now()
);
alter table public.sales_delivery_costs enable row level security;
create policy sales_delivery_costs_select on public.sales_delivery_costs for select to authenticated
using(exists(select 1 from public.sales_deliveries d where d.id=sales_delivery_id and private.has_permission('sales.view',d.branch_id)));
revoke all privileges on table public.sales_delivery_costs from public,anon,authenticated;
grant select on table public.sales_delivery_costs to authenticated;
-- The delivery posting trigger also stores the immutable unit cost captured at issue time.
-- The function body is replaced by this migration's SQL implementation recorded in the database version.
