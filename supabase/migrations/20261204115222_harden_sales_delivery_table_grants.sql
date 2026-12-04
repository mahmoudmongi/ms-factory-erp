-- Revoke inherited and explicit client privileges; authenticated users may read through RLS only.
revoke all privileges on table public.sales_deliveries, public.sales_delivery_lines from public, anon, authenticated;
grant select on table public.sales_deliveries, public.sales_delivery_lines to authenticated;
