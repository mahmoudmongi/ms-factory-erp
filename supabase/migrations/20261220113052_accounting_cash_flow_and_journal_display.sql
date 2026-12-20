-- Cash-flow totals and journal totals for display and exports.
create or replace function public.accounting_cash_flow_display(p_branch_id uuid,p_start_date date,p_end_date date)
returns table(rows jsonb,metrics jsonb)
language sql stable security invoker set search_path = ''
as $$
  with source as materialized (
    select * from public.accounting_cash_flow_statement(p_branch_id,p_start_date,p_end_date)
  ), totals as (
    select coalesce(sum(cash_inflow) filter(where cash_flow_category<>'excluded'),0) as inflow,
      coalesce(sum(cash_outflow) filter(where cash_flow_category<>'excluded'),0) as outflow,
      coalesce(sum(net_cash_flow) filter(where cash_flow_category<>'excluded'),0) as net from source
  )
  select coalesce((select jsonb_agg(to_jsonb(s) order by s.account_code) from source s),'[]'::jsonb),to_jsonb(t) from totals t;
$$;

create or replace function public.accounting_journal_display(p_branch_id uuid,p_journal_ids uuid[])
returns table(journal_id uuid,debit numeric,credit numeric)
language sql stable security invoker set search_path = ''
as $$
  select j.id,coalesce(sum(l.debit),0),coalesce(sum(l.credit),0)
  from public.journals j left join public.journal_lines l on l.journal_id=j.id
  where j.branch_id=p_branch_id and j.id=any(p_journal_ids) group by j.id;
$$;
