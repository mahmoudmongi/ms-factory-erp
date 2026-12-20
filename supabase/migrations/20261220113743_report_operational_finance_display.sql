-- Report rows and their headline indicators are produced together.
create or replace function public.report_operational_finance_display(
  p_branch_id uuid,p_kind text,p_from date,p_to date
)
returns table(rows jsonb,metrics jsonb)
language plpgsql stable security invoker set search_path = ''
as $$
begin
  if p_kind in ('sales','purchases') then
    return query with source as materialized (
      select * from public.report_document_totals(p_branch_id,
        case when p_kind='sales' then 'sales_invoice' else 'purchase_invoice' end,p_from,p_to)
    ), totals as (
      select count(*) as n,coalesce(sum(amount_base),0) as amount,count(distinct party_id) as parties from source
    )
    select coalesce((select jsonb_agg(to_jsonb(s) order by s.document_date desc,s.id) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.amount,'count',t.n,'average',coalesce(t.amount/nullif(t.n,0),0),'secondary',t.parties) from totals t;
  elsif p_kind='returns' then
    return query with source as materialized (select * from public.report_returns_rows(p_branch_id,p_from,p_to)),
    totals as (select count(*) as n,coalesce(sum(amount_base),0) as amount,count(distinct party_id) as parties from source)
    select coalesce((select jsonb_agg(to_jsonb(s) order by s.return_date desc,s.id) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.amount,'count',t.n,'average',coalesce(t.amount/nullif(t.n,0),0),'secondary',t.parties) from totals t;
  elsif p_kind='treasury' then
    return query with source as materialized (select * from public.report_treasury_rows(p_branch_id,p_from,p_to)),
    totals as (select count(*) as n,coalesce(sum(amount_base),0) as amount,count(distinct party_id) as parties from source)
    select coalesce((select jsonb_agg(to_jsonb(s) order by s.document_date desc,s.id) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.amount,'count',t.n,'average',coalesce(t.amount/nullif(t.n,0),0),'secondary',t.parties) from totals t;
  elsif p_kind in ('topCustomers','topSuppliers') then
    return query with source as materialized (
      select * from public.report_top_parties(p_branch_id,case when p_kind='topCustomers' then 'sales_invoice' else 'purchase_invoice' end,p_from,p_to)
    ), totals as (select count(*) as n,coalesce(sum(amount_base),0) as amount,coalesce(max(amount_base),0) as largest,
      coalesce(sum(doc_count),0) as documents from source)
    select coalesce((select jsonb_agg(to_jsonb(s) order by s.amount_base desc,s.party_id) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.amount,'count',t.n,'average',coalesce(t.amount/nullif(t.n,0),0),
        'secondary',t.largest,'extra',t.documents) from totals t;
  elsif p_kind in ('topProducts','profitability') then
    return query with source as materialized (select * from public.report_top_products(p_branch_id,p_from,p_to)),
    totals as (select count(*) as n,count(*) filter(where cost_base>0) as cost_n,coalesce(sum(revenue_base),0) as amount,
      coalesce(sum(cost_base) filter(where cost_base>0),0) as cost,coalesce(max(revenue_base),0) as largest,
      coalesce(sum(quantity),0) as quantity from source)
    select coalesce((select jsonb_agg(to_jsonb(s) order by s.revenue_base desc,s.product_id) from source s),'[]'::jsonb),
      case when p_kind='topProducts' then jsonb_build_object('total',t.amount,'count',t.n,
        'average',coalesce(t.amount/nullif(t.n,0),0),'secondary',t.largest,'extra',t.quantity)
      else jsonb_build_object('total',t.amount,'count',t.cost_n,'average',t.amount-t.cost,'secondary',t.cost,'extra',t.amount-t.cost) end
    from totals t;
  else
    raise exception 'Unsupported report kind' using errcode='22023';
  end if;
end;
$$;
