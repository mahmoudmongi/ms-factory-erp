-- Compact display contracts for the dashboard. Calculations stay in PostgreSQL.
create or replace function public.dashboard_finance_display(
  p_branch_id uuid,p_from_date date,p_to_date date,p_include_rankings boolean
)
returns table(summary_rows jsonb,performance jsonb,metrics jsonb)
language sql stable security invoker set search_path = ''
as $$
  with summary as materialized (
    select * from public.dashboard_finance_summary(p_branch_id,p_from_date,p_to_date)
  ), performance as materialized (
    select * from public.dashboard_financial_performance(p_branch_id,p_from_date,p_to_date)
  ), currency as (
    select o.base_currency::text as code from public.branches b
    join public.organizations o on o.id=b.organization_id where b.id=p_branch_id
  ), counts as (
    select coalesce(s.sales_count,0) as sales,coalesce(s.purchase_count,0) as purchases
    from summary s where s.row_kind='counts'
  ), base as (
    select coalesce(s.sales_amount-s.sales_returns,0) as sales,
      coalesce(s.purchase_amount-s.purchase_returns,0) as purchases
    from summary s join currency c on c.code=s.currency_code where s.row_kind='currency'
  ), ranked as (
    select s.*,row_number() over(partition by s.row_kind
      order by coalesce(nullif(s.total_amount,0),s.quantity,0) desc,s.ref_id) as rank_no
    from summary s where s.row_kind in ('party','product','product_qty')
  ), display_rows as (
    select to_jsonb(s)||jsonb_build_object('net_sales',s.sales_amount-s.sales_returns,
      'net_purchases',s.purchase_amount-s.purchase_returns) as item
    from summary s where s.row_kind in ('currency','month')
    union all
    select to_jsonb(r)-'rank_no' from ranked r where p_include_rankings and r.rank_no<=5
  ), returns_total as (
    select coalesce(sum(s.sales_returns),0) as sales,coalesce(sum(s.purchase_returns),0) as purchases
    from summary s where s.row_kind='month'
  ), return_count as (
    select
      (select count(*) from public.sales_returns r where r.branch_id=p_branch_id and r.status='posted'
       and (p_from_date is null or r.return_date>=p_from_date) and (p_to_date is null or r.return_date<=p_to_date))
      +(select count(*) from public.purchase_returns r where r.branch_id=p_branch_id and r.status='posted'
       and (p_from_date is null or r.return_date>=p_from_date) and (p_to_date is null or r.return_date<=p_to_date)) as n
  )
  select coalesce((select jsonb_agg(d.item) from display_rows d),'[]'::jsonb),
    coalesce((select to_jsonb(p) from performance p),'{}'::jsonb),
    jsonb_build_object(
      'sales_count',coalesce((select c.sales from counts c),0),
      'purchase_count',coalesce((select c.purchases from counts c),0),
      'movement_count',coalesce((select c.sales+c.purchases from counts c),0)+(select n from return_count),
      'sales_returns',(select r.sales from returns_total r),
      'purchase_returns',(select r.purchases from returns_total r),
      'average_sale',coalesce((select b.sales from base b)/nullif((select c.sales from counts c),0),0),
      'average_purchase',coalesce((select b.purchases from base b)/nullif((select c.purchases from counts c),0),0),
      'net_margin',coalesce((select 100*p.net/nullif(b.sales,0) from performance p cross join base b),0),
      'gross_margin',coalesce((select 100*(p.revenue-p.costs)/nullif(p.revenue,0) from performance p),0),
      'net_cash',coalesce((select p.cash_in-p.cash_out from performance p),0)
    );
$$;

create or replace function public.dashboard_receivables_display(p_branch_id uuid,p_as_of_date date)
returns table(result jsonb) language plpgsql stable security invoker set search_path = ''
as $$
declare
  a record;
  b record;
  v_org uuid;
  v_receivables numeric;
  v_payables numeric;
begin
  select * into a from public.dashboard_invoice_aging(p_branch_id,p_as_of_date);
  select organization_id into v_org from public.branches where id=p_branch_id;
  begin
    select * into b from public.dashboard_party_balance_totals(v_org,p_as_of_date);
    v_receivables:=b.receivables;
    v_payables:=b.payables;
  exception when others then
    v_receivables:=a.receivables;
    v_payables:=a.payables;
  end;
  return query select to_jsonb(a)||jsonb_build_object('receivables',coalesce(v_receivables,0),
    'payables',coalesce(v_payables,0),'net',coalesce(v_receivables,0)-coalesce(v_payables,0));
end;
$$;

create or replace function public.dashboard_treasury_display(p_branch_id uuid)
returns table(currency_code text,cash numeric,bank numeric,wallets numeric,account_count bigint)
language sql stable security invoker set search_path = ''
as $$
  with balances as materialized (select * from public.get_treasury_balances(p_branch_id)),
  cash as (
    select coalesce(sum(b.balance_base),0) as amount,count(*) as n from public.cash_boxes c
    left join balances b on b.account_id=c.gl_account_id where c.branch_id=p_branch_id and c.is_active
  ), bank as (
    select coalesce(sum(b.balance_base),0) as amount,count(*) as n from public.bank_accounts a
    left join balances b on b.account_id=a.gl_account_id
    where a.branch_id=p_branch_id and a.is_active and a.wallet_account_id is null
  ), wallet as (
    select coalesce(sum(b.balance_base),0) as amount from public.wallet_accounts w
    left join balances b on b.account_id=w.gl_account_id where w.branch_id=p_branch_id and w.is_active
  )
  select o.base_currency::text,c.amount,b.amount,w.amount,c.n+b.n
  from public.branches br join public.organizations o on o.id=br.organization_id
  cross join cash c cross join bank b cross join wallet w where br.id=p_branch_id;
$$;
