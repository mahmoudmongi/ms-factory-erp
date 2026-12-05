alter function public.reopen_financial_period(uuid,text) security invoker;
revoke all on function public.reopen_financial_period(uuid,text) from public,anon;
grant execute on function public.reopen_financial_period(uuid,text) to authenticated;
grant execute on function private.reopen_financial_period_impl(uuid,text) to authenticated;
revoke all on function private.reopen_financial_period_impl(uuid,text) from public,anon;