-- Server-side display aggregates. These read existing reporting functions and ledgers.
-- No operational records are changed.
create or replace function public.dashboard_document_activity(
  p_branch_id uuid, p_from_date date, p_to_date date
)
returns table(row_kind text, month_key text, document_type text, document_count bigint, sales_count bigint, purchase_count bigint)
language sql stable security invoker set search_path = ''
as $$
  with docs as materialized (
    select d.document_date, d.document_type::text as kind
    from public.documents d
    where d.branch_id=p_branch_id
      and (p_from_date is null or d.document_date>=p_from_date)
      and (p_to_date is null or d.document_date<=p_to_date)
  ), types as (
    select kind,count(*) as n from docs group by kind order by count(*) desc,kind limit 8
  )
  select 'month'::text,to_char(d.document_date,'YYYY-MM'),null::text,count(*),
    count(*) filter(where d.kind like 'sales%'),count(*) filter(where d.kind like 'purchase%')
  from docs d group by to_char(d.document_date,'YYYY-MM')
  union all
  select 'type',null,t.kind,t.n,0::bigint,0::bigint from types t
  union all
  select 'total',null,null,count(*),0::bigint,0::bigint from docs;
$$;

create or replace function public.dashboard_financial_performance(
  p_branch_id uuid, p_from_date date, p_to_date date
)
returns table(revenue numeric, costs numeric, expenses numeric, net numeric, cash_in numeric, cash_out numeric, expense_rows jsonb)
language sql stable security invoker set search_path = ''
as $$
  with accounts as materialized (
    select * from public.dashboard_journal_account_totals(p_branch_id,p_from_date,p_to_date)
  ), cash_ids as (
    select c.gl_account_id as id from public.cash_boxes c
      where c.branch_id=p_branch_id and c.is_active and c.gl_account_id is not null
    union
    select b.gl_account_id from public.bank_accounts b
      where b.branch_id=p_branch_id and b.is_active and b.wallet_account_id is null and b.gl_account_id is not null
  ), totals as (
    select
      coalesce(sum(a.period_credit-a.period_debit) filter(where a.account_type='revenue'),0) as rev,
      coalesce(sum(a.period_debit-a.period_credit) filter(where a.account_type='cost_of_sales'),0) as cost,
      coalesce(sum(a.period_debit-a.period_credit) filter(where a.account_type='expense'),0) as exp,
      coalesce(sum(a.period_debit) filter(where a.account_id in (select id from cash_ids)),0) as cin,
      coalesce(sum(a.period_credit) filter(where a.account_id in (select id from cash_ids)),0) as cout
    from accounts a
  ), ranked as (
    select a.account_name_ar,a.account_name_en,a.period_debit-a.period_credit as amount,
      row_number() over(order by a.period_debit-a.period_credit desc,a.account_code) as rn
    from accounts a where a.account_type='expense' and a.period_debit-a.period_credit<>0
  ), expense_list as (
    select r.rn,r.account_name_ar as name_ar,r.account_name_en as name_en,r.amount from ranked r where r.rn<=5
    union all
    select 6,'أخرى','Other',sum(r.amount) from ranked r where r.rn>5 having count(*)>0
  )
  select t.rev,t.cost,t.exp,t.rev-t.cost-t.exp,t.cin,t.cout,
    coalesce((select jsonb_agg(jsonb_build_object('name_ar',e.name_ar,'name_en',e.name_en,'value',e.amount) order by e.rn)
      from expense_list e),'[]'::jsonb)
  from totals t;
$$;

create or replace function public.dashboard_invoice_aging(
  p_branch_id uuid, p_as_of_date date
)
returns table(receivables numeric,payables numeric,overdue numeric,due_soon numeric,
  overdue_count bigint,due_soon_count bigint,overdue_sales numeric,overdue_sales_count bigint,
  overdue_purchases numeric,overdue_purchases_count bigint,aging_totals numeric[])
language sql stable security invoker set search_path = ''
as $$
  with invoices as materialized (
    select i.document_type,i.due_date,i.remaining,
      i.remaining*coalesce(nullif(i.exchange_rate,0),1) as amount
    from public.dashboard_invoice_outstanding(p_branch_id,p_as_of_date) i
  )
  select
    coalesce(sum(amount) filter(where document_type='sales_invoice'),0),
    coalesce(sum(amount) filter(where document_type<>'sales_invoice'),0),
    coalesce(sum(amount) filter(where remaining>0.005 and due_date<p_as_of_date),0),
    coalesce(sum(amount) filter(where remaining>0.005 and due_date between p_as_of_date and p_as_of_date+7),0),
    count(*) filter(where remaining>0.005 and due_date<p_as_of_date),
    count(*) filter(where remaining>0.005 and due_date between p_as_of_date and p_as_of_date+7),
    coalesce(sum(amount) filter(where document_type='sales_invoice' and remaining>0.005 and due_date<p_as_of_date),0),
    count(*) filter(where document_type='sales_invoice' and remaining>0.005 and due_date<p_as_of_date),
    coalesce(sum(amount) filter(where document_type='purchase_invoice' and remaining>0.005 and due_date<p_as_of_date),0),
    count(*) filter(where document_type='purchase_invoice' and remaining>0.005 and due_date<p_as_of_date),
    array[
      coalesce(sum(amount) filter(where document_type='sales_invoice' and remaining>0.005 and due_date>=p_as_of_date),0),
      coalesce(sum(amount) filter(where document_type='sales_invoice' and remaining>0.005 and p_as_of_date-due_date between 1 and 30),0),
      coalesce(sum(amount) filter(where document_type='sales_invoice' and remaining>0.005 and p_as_of_date-due_date between 31 and 60),0),
      coalesce(sum(amount) filter(where document_type='sales_invoice' and remaining>0.005 and p_as_of_date-due_date between 61 and 90),0),
      coalesce(sum(amount) filter(where document_type='sales_invoice' and remaining>0.005 and p_as_of_date-due_date>90),0)
    ]
  from invoices;
$$;

create or replace function public.dashboard_party_balance_totals(p_organization_id uuid,p_as_of_date date)
returns table(receivables numeric,payables numeric)
language sql stable security invoker set search_path = ''
as $$
  select coalesce(sum(b.balance) filter(where b.balance>0),0),
    coalesce(-sum(b.balance) filter(where b.balance<0),0)
  from public.party_balances(p_organization_id,p_as_of_date) b;
$$;

create or replace function public.dashboard_cash_history(p_branch_id uuid,p_to_date date)
returns table(month_key text,cash_balance numeric,bank_balance numeric,balance numeric)
language sql stable security invoker set search_path = ''
as $$
  with ids as (
    select
      array(select distinct c.gl_account_id from public.cash_boxes c where c.branch_id=p_branch_id and c.is_active and c.gl_account_id is not null) as cash,
      array(select distinct b.gl_account_id from public.bank_accounts b where b.branch_id=p_branch_id and b.is_active and b.wallet_account_id is null and b.gl_account_id is not null) as bank
  ), monthly as (
    select m.* from ids cross join lateral public.dashboard_cash_monthly(p_branch_id,p_to_date,ids.cash,ids.bank) m
  ), running as (
    select m.month_key,sum(m.cash_net) over(order by m.month_key) as cash,
      sum(m.bank_net) over(order by m.month_key) as bank from monthly m
  )
  select r.month_key,r.cash,r.bank,r.cash+r.bank from running r order by r.month_key;
$$;

create or replace function public.report_party_aging_summary(p_branch_id uuid,p_as_of date)
returns table(party_id uuid,party_name_ar text,party_name_en text,receivable numeric,payable numeric,
  document_count bigint,oldest_due date,overdue_base numeric)
language sql stable security invoker set search_path = ''
as $$
  with org as (select b.organization_id from public.branches b where b.id=p_branch_id),
  invoices as materialized (
    select r.party_id,coalesce(r.due_date,r.document_date) as due_date,r.remaining_base
    from public.report_invoice_remaining(p_branch_id,'sales_invoice',p_as_of) r
    union all
    select r.party_id,coalesce(r.due_date,r.document_date),r.remaining_base
    from public.report_invoice_remaining(p_branch_id,'purchase_invoice',p_as_of) r
  ), grouped as (
    select i.party_id,count(*) as n,min(i.due_date) as oldest,
      coalesce(sum(i.remaining_base) filter(where i.due_date<p_as_of),0) as overdue
    from invoices i group by i.party_id
  ), balances as materialized (
    select b.party_id,b.balance from org cross join lateral public.party_balances(org.organization_id,p_as_of) b
  ), ids as (
    select g.party_id from grouped g union select b.party_id from balances b
  )
  select i.party_id,p.name_ar::text,p.name_en::text,
    greatest(coalesce(b.balance,0),0),greatest(-coalesce(b.balance,0),0),
    coalesce(g.n,0),g.oldest,coalesce(g.overdue,0)
  from ids i
  left join grouped g on g.party_id is not distinct from i.party_id
  left join balances b on b.party_id is not distinct from i.party_id
  left join public.parties p on p.id=i.party_id
  where abs(coalesce(b.balance,0))>0.005 or coalesce(g.n,0)>0
  order by abs(coalesce(b.balance,0)) desc;
$$;
