-- Account drilldowns return running balances and period totals with their rows.
create or replace function public.report_account_ledger_display(
  p_branch_id uuid,p_account_ref text,p_from date,p_to date
)
returns table(rows jsonb,metrics jsonb)
language sql stable security invoker set search_path = ''
as $$
  with account as (
    select a.id from public.chart_of_accounts a join public.branches b on b.organization_id=a.organization_id
    where b.id=p_branch_id and (a.id::text=p_account_ref or a.account_code=p_account_ref)
    order by case when a.id::text=p_account_ref then 0 else 1 end limit 1
  ), source as materialized (
    select l.* from account a cross join lateral public.accounting_account_ledger(
      p_branch_id,a.id,coalesce(p_from,'1900-01-01'::date),coalesce(p_to,'9999-12-31'::date)) l
  ), running as (
    select s.*,sum(coalesce(s.debit,0)-coalesce(s.credit,0)) over(
      order by s.journal_date,s.journal_number,s.journal_id,s.line_description,s.debit,s.credit
      rows between unbounded preceding and current row) as running_balance from source s
  ), totals as (
    select count(*) as n,coalesce(sum(debit),0) as debit,coalesce(sum(credit),0) as credit from source
  )
  select coalesce((select jsonb_agg(to_jsonb(r) order by r.journal_date,r.journal_number,r.journal_id,r.line_description,r.debit,r.credit)
    from running r),'[]'::jsonb),jsonb_build_object('count',t.n,'debit',t.debit,'credit',t.credit,'balance',t.debit-t.credit)
  from totals t;
$$;
