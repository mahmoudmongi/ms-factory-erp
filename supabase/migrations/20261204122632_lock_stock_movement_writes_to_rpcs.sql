revoke insert,update,delete on public.stock_movements from public,anon,authenticated;
grant select on public.stock_movements to authenticated;
