-- Running treasury balances are calculated with the statement in PostgreSQL.
create or replace function public.treasury_statement_display(
  p_branch_id uuid,p_account_id uuid,p_from date,p_to date
)
returns table(row_data jsonb,running_balance numeric,opening_balance numeric)
language sql stable security invoker set search_path = ''
as $$
  with opening as (
    select case when p_from is null then 0::numeric
      else public.account_balance_as_of(p_branch_id,p_account_id,p_from) end as balance
  ), source as materialized (
    select * from public.treasury_account_statement(p_branch_id,p_account_id,p_from,p_to)
  )
  select to_jsonb(s),o.balance+sum(coalesce(s.debit,0)-coalesce(s.credit,0))
    over(order by s.journal_date,s.journal_number,s.id rows between unbounded preceding and current row),o.balance
  from source s cross join opening o order by s.journal_date,s.journal_number,s.id;
$$;
