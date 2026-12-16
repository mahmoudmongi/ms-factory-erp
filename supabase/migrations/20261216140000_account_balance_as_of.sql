-- Account balance as of a date (branch-scoped, posted journals only),
-- mirroring get_treasury_balances_impl's conversion exactly:
-- sum((debit-credit)/nullif(exchange_rate,0)) over journal lines whose
-- journal_date is strictly before p_before_date. Used by the treasury
-- account statement to fetch only the requested period's lines server-side
-- while still showing an exact opening balance for that period.
create or replace function private.account_balance_as_of_impl(p_branch_id uuid,p_account_id uuid,p_before_date date)
returns numeric
language plpgsql stable security definer set search_path=''
as $function$
begin
  if auth.uid() is null or not private.has_any_permission(array['treasury.view','treasury.manage'],p_branch_id) then raise exception 'Treasury read permission required' using errcode='42501'; end if;
  return coalesce((
    select sum((jl.debit-jl.credit)/nullif(jl.exchange_rate,0))
    from public.journal_lines jl
    join public.journals j on j.id=jl.journal_id
    where j.branch_id=p_branch_id and j.status='posted' and jl.account_id=p_account_id and j.journal_date < p_before_date
  ),0)::numeric;
end;$function$;
create or replace function public.account_balance_as_of(p_branch_id uuid,p_account_id uuid,p_before_date date)
returns numeric
language sql stable set search_path='public','private','pg_temp'
as $function$ select * from private.account_balance_as_of_impl($1,$2,$3); $function$;

revoke all on function private.account_balance_as_of_impl(uuid,uuid,date) from public,anon;
grant execute on function private.account_balance_as_of_impl(uuid,uuid,date) to authenticated;
revoke all on function public.account_balance_as_of(uuid,uuid,date) from public,anon;
grant execute on function public.account_balance_as_of(uuid,uuid,date) to authenticated;
