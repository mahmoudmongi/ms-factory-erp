-- Test-only corrections to dashboard display contracts.
begin;

create or replace function public.dashboard_inventory_summary(p_branch_id uuid)
returns table(total_value numeric,item_count bigint,total_units numeric,low_stock_count bigint,warehouses jsonb)
language plpgsql stable security invoker set search_path=''
as $function$
declare v_organization_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_branch_id is null then raise exception 'A valid branch is required' using errcode='22023'; end if;
 select b.organization_id into v_organization_id from public.branches b where b.id=p_branch_id;
 if v_organization_id is null then raise exception 'Branch not found' using errcode='P0002'; end if;
 return query
 with valuation as (
  select v.product_id,v.warehouse_id,v.warehouse_name_ar,v.warehouse_name_en,
         sum(v.quantity_on_hand)::numeric quantity,sum(v.inventory_value)::numeric value
  from public.inventory_valuation v
  where v.branch_id=p_branch_id and v.quantity_on_hand>0
  group by v.product_id,v.warehouse_id,v.warehouse_name_ar,v.warehouse_name_en
 ), warehouse_totals as (
  select warehouse_id,warehouse_name_ar,warehouse_name_en,sum(value) value
  from valuation group by warehouse_id,warehouse_name_ar,warehouse_name_en
 ), wip as (
  select coalesce(sum(jl.debit-jl.credit),0) value
  from public.journal_lines jl join public.journals j on j.id=jl.journal_id
  join public.chart_of_accounts a on a.id=jl.account_id
  where j.branch_id=p_branch_id and j.status='posted' and a.account_code='1310'
 ), product_qty as (
  select v.product_id,sum(v.quantity_on_hand)::numeric quantity
  from public.inventory_valuation v where v.branch_id=p_branch_id group by v.product_id
 ), low_stock as (
  select count(*)::bigint low_count from public.products p
  left join product_qty q on q.product_id=p.id
  where p.organization_id=v_organization_id and p.is_active and p.reorder_level>0
    and coalesce(q.quantity,0)<=p.reorder_level
 ), warehouse_values as (
  select jsonb_agg(jsonb_build_object('warehouse_id',warehouse_id,'label_ar',warehouse_name_ar,
    'label_en',warehouse_name_en,'value',value) order by value desc) rows
  from (
    select * from warehouse_totals
    union all
    select null::uuid,'مخزون تحت التشغيل','Work in Progress',w.value from wip w where abs(w.value)>0.005
  ) u
 )
 select coalesce((select sum(value) from valuation),0)+coalesce((select value from wip),0),
   (select count(distinct product_id) from valuation),
   coalesce((select sum(quantity_on_hand) from public.inventory_valuation where branch_id=p_branch_id),0),
   (select low_count from low_stock),
   coalesce((select rows from warehouse_values),'[]'::jsonb);
end
$function$;

create or replace function public.dashboard_treasury_display(p_branch_id uuid)
returns table(currency_code text,cash numeric,bank numeric,wallets numeric,account_count bigint)
language sql stable security invoker set search_path=''
as $$
  with balances as materialized (select * from public.get_treasury_balances(p_branch_id)),
  cash as (select coalesce(sum(b.balance_base),0) amount,count(*) n from public.cash_boxes c
    left join balances b on b.account_id=c.gl_account_id where c.branch_id=p_branch_id and c.is_active),
  bank as (select coalesce(sum(b.balance_base),0) amount,count(*) n from public.bank_accounts a
    left join balances b on b.account_id=a.gl_account_id
    where a.branch_id=p_branch_id and a.is_active and a.wallet_account_id is null),
  wallet as (select coalesce(sum(b.balance_base),0) amount,count(*) n from public.wallet_accounts w
    left join balances b on b.account_id=w.gl_account_id where w.branch_id=p_branch_id and w.is_active)
  select o.base_currency::text,c.amount,b.amount,w.amount,c.n+b.n+w.n
  from public.branches br join public.organizations o on o.id=br.organization_id
  cross join cash c cross join bank b cross join wallet w where br.id=p_branch_id;
$$;

create or replace function public.dashboard_financial_performance(
  p_branch_id uuid,p_from_date date,p_to_date date
)
returns table(revenue numeric,costs numeric,expenses numeric,net numeric,cash_in numeric,cash_out numeric,expense_rows jsonb)
language sql stable security invoker set search_path=''
as $$
  with accounts as materialized (
    select * from public.dashboard_journal_account_totals(p_branch_id,p_from_date,p_to_date)
  ), cash_ids as (
    select c.gl_account_id id from public.cash_boxes c
      where c.branch_id=p_branch_id and c.is_active and c.gl_account_id is not null
    union
    select b.gl_account_id from public.bank_accounts b
      where b.branch_id=p_branch_id and b.is_active and b.wallet_account_id is null and b.gl_account_id is not null
    union
    select w.gl_account_id from public.wallet_accounts w
      where w.branch_id=p_branch_id and w.is_active and w.gl_account_id is not null
  ), totals as (
    select
      coalesce(sum(a.period_credit-a.period_debit) filter(where a.account_type='revenue' and a.account_code<>'4910'),0) rev,
      coalesce(sum(a.period_debit-a.period_credit) filter(where a.account_code='5100'),0) cost,
      coalesce(sum(a.period_debit-a.period_credit) filter(where a.account_type='expense'),0)
        +coalesce(sum(a.period_debit-a.period_credit) filter(where a.account_code='7200'),0)
        -coalesce(sum(a.period_credit-a.period_debit) filter(where a.account_code='4910'),0) exp,
      coalesce(sum(a.period_debit) filter(where a.account_id in (select id from cash_ids)),0) cin,
      coalesce(sum(a.period_credit) filter(where a.account_id in (select id from cash_ids)),0) cout
    from accounts a
  ), ranked as (
    select a.account_name_ar,a.account_name_en,
      case when a.account_code='4910' then -(a.period_credit-a.period_debit)
           else a.period_debit-a.period_credit end amount,
      row_number() over(order by case when a.account_code='4910' then -(a.period_credit-a.period_debit)
        else a.period_debit-a.period_credit end desc,a.account_code) rn
    from accounts a
    where (a.account_type='expense' or a.account_code in ('7200','4910'))
      and (a.period_debit-a.period_credit)<>0
  ), expense_list as (
    select r.rn,r.account_name_ar name_ar,r.account_name_en name_en,r.amount from ranked r where r.rn<=5
    union all
    select 6,'أخرى','Other',sum(r.amount) from ranked r where r.rn>5 having count(*)>0
  )
  select t.rev,t.cost,t.exp,t.rev-t.cost-t.exp,t.cin,t.cout,
    coalesce((select jsonb_agg(jsonb_build_object('name_ar',e.name_ar,'name_en',e.name_en,'value',e.amount) order by e.rn)
      from expense_list e),'[]'::jsonb)
  from totals t;
$$;

create or replace function public.dashboard_core_display(p_branch_id uuid)
returns table(stats jsonb,recent jsonb)
language sql stable security invoker set search_path=''
as $$
  with br as (select b.id,b.organization_id from public.branches b where b.id=p_branch_id),
  docs as materialized (
    select d.id,d.document_number,d.document_type,d.document_date,d.status,d.party_id,
      d.currency_code,d.header_discount_amount,d.exchange_rate
    from public.documents d join br on br.id=d.branch_id
  ), counts as (
    select count(*) total,count(*) filter(where document_type='sales_invoice' and status='posted') sales,
      count(*) filter(where document_type='purchase_invoice' and status='posted') purchases from docs
  ), latest as (select * from docs order by document_date desc,id desc limit 8)
  select jsonb_build_object(
    'products',(select count(*) from public.products p join br on br.organization_id=p.organization_id),
    'warehouses',(select count(*) from public.warehouses w join br on br.id=w.branch_id),
    'parties',(select count(*) from public.parties p join br on br.organization_id=p.organization_id),
    'documents',c.total,'salesInvoices',c.sales,'purchaseInvoices',c.purchases),
    coalesce((select jsonb_agg(to_jsonb(d) order by d.document_date desc,d.id desc) from latest d),'[]'::jsonb)
  from counts c;
$$;

commit;
