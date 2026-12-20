-- Display-ready cash flow and invoice aging report summaries.
create or replace function public.report_cash_flow_display(p_branch_id uuid,p_start_date date,p_end_date date)
returns table(rows jsonb,metrics jsonb)
language sql stable security invoker set search_path = ''
as $$
  with source as materialized (
    select * from public.accounting_cash_account_flow(p_branch_id,p_start_date,p_end_date)
  ), visible as (
    select * from source s where abs(coalesce(s.closing_balance,0))+abs(coalesce(s.cash_inflow,0))+abs(coalesce(s.cash_outflow,0))>=0.005
  ), totals as (
    select count(*) as n,coalesce(sum(opening_balance),0) as opening,coalesce(sum(cash_inflow),0) as inflow,
      coalesce(sum(cash_outflow),0) as outflow,coalesce(sum(closing_balance),0) as closing from visible
  )
  select coalesce((select jsonb_agg(to_jsonb(v) order by v.account_code) from visible v),'[]'::jsonb),
    jsonb_build_object('total',t.opening,'count',t.n,'average',t.outflow,'secondary',t.inflow,'extra',t.closing) from totals t;
$$;

create or replace function public.report_invoice_aging_display(p_branch_id uuid,p_document_type text,p_as_of date)
returns table(rows jsonb,metrics jsonb)
language sql stable security invoker set search_path = ''
as $$
  with source as materialized (
    select r.*,greatest(0,p_as_of-coalesce(r.due_date,r.document_date)) as age
    from public.report_invoice_remaining(p_branch_id,p_document_type,p_as_of) r
  ), prepared as (
    select s.*,case when s.age<=30 then 0 when s.age<=60 then 1 when s.age<=90 then 2 else 3 end as bucket_index
    from source s
  ), totals as (
    select count(*) as n,coalesce(sum(remaining_base),0) as amount,
      coalesce(sum(remaining_base) filter(where bucket_index>0),0) as aged from prepared
  )
  select coalesce((select jsonb_agg(to_jsonb(p) order by p.document_date desc,p.id) from prepared p),'[]'::jsonb),
    jsonb_build_object('total',t.amount,'count',t.n,'average',coalesce(t.amount/nullif(t.n,0),0),'secondary',t.aged) from totals t;
$$;
