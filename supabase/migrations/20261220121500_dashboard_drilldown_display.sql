-- Dashboard drilldowns return display rows and column totals from PostgreSQL.
create or replace function public.dashboard_drilldown_display(
  p_branch_id uuid,p_key text,p_from date,p_to date
) returns table(rows jsonb,totals jsonb)
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_org uuid;
  v_rows jsonb := '[]'::jsonb;
  v_totals jsonb;
  v_asof date := coalesce(p_to,current_date);
begin
  select b.organization_id into v_org from public.branches b where b.id=p_branch_id;
  if v_org is null then raise exception 'Branch not found'; end if;
  if p_from is not null and p_to is not null and p_to<p_from then raise exception 'Invalid date range'; end if;

  if p_key='products' then
    select coalesce(jsonb_agg(to_jsonb(s) order by s.sku),'[]') into v_rows from (
      select sku,name_ar,name_en,product_kind as kind,base_unit as unit from public.products where organization_id=v_org
    ) s;
  elsif p_key='warehouses' then
    select coalesce(jsonb_agg(to_jsonb(s) order by s.code),'[]') into v_rows from (
      select code,name_ar,name_en,warehouse_type as kind,is_active as active from public.warehouses where branch_id=p_branch_id
    ) s;
  elsif p_key in ('parties','customersOnly','suppliersOnly') then
    select coalesce(jsonb_agg(to_jsonb(s) order by s.code),'[]') into v_rows from (
      select party_code as code,name_ar,name_en,party_kind as kind,is_active as active from public.parties
      where organization_id=v_org and (p_key='parties' or
        (p_key='customersOnly' and party_kind in ('customer','both')) or
        (p_key='suppliersOnly' and party_kind in ('supplier','both')))
    ) s;
  elsif p_key='documents' then
    select coalesce(jsonb_agg(to_jsonb(s) order by s.date desc),'[]') into v_rows from (
      select d.document_number as number,d.document_type as type,d.document_date as date,d.status,
        p.name_ar as party_ar,p.name_en as party_en
      from public.documents d left join public.parties p on p.id=d.party_id
      where d.branch_id=p_branch_id and (p_from is null or d.document_date>=p_from) and (p_to is null or d.document_date<=p_to)
    ) s;
  elsif p_key in ('salesInvoices','purchaseInvoices') or p_key like 'currency:%' then
    select coalesce(jsonb_agg(to_jsonb(s) order by s.date desc,s.number),'[]') into v_rows from (
      select d.document_number as number,d.document_date as date,d.document_type as type,
        d.party_name_ar as party_ar,d.party_name_en as party_en,d.currency_code as currency,
        case when p_key like 'currency:%' then d.total else greatest(0,d.total-d.returned_total) end as total
      from public.dashboard_invoice_list(p_branch_id,
        case when p_key='salesInvoices' then 'sales_invoice' when p_key='purchaseInvoices' then 'purchase_invoice' end,
        case when p_key like 'currency:%' then substring(p_key from 10) end,p_from,p_to) d
    ) s;
  elsif p_key in ('cash','bank','wallets','cashBankCombined','cashBoxes') then
    with balances as materialized (select * from public.dashboard_journal_account_totals(p_branch_id,null,v_asof)),
    accounts as (
      select 'cash' as kind,c.account_code as code,c.name_ar,c.name_en,c.gl_account_id from public.cash_boxes c
       where c.branch_id=p_branch_id and (p_key='cash' or (p_key in ('cashBankCombined','cashBoxes') and c.is_active))
      union all
      select 'bank',b.bank_code,b.bank_name_ar,b.bank_name_en,b.gl_account_id from public.bank_accounts b
       where b.branch_id=p_branch_id and b.wallet_account_id is null and
        (p_key='bank' or (p_key in ('cashBankCombined','cashBoxes') and b.is_active))
      union all
      select 'wallet',w.wallet_code,w.name_ar,w.name_en,w.gl_account_id from public.wallet_accounts w
       where w.branch_id=p_branch_id and p_key='wallets'
    )
    select coalesce(jsonb_agg(to_jsonb(s) order by s.code),'[]') into v_rows from (
      select a.kind,a.code,a.name_ar,a.name_en,coalesce(b.period_debit-b.period_credit,0) as balance
      from accounts a left join balances b on b.account_id=a.gl_account_id
    ) s;
  elsif p_key in ('inventoryValue','inventoryItems','lowStock') then
    if p_key='inventoryValue' then
      select coalesce(jsonb_agg(to_jsonb(s) order by s.sku,s.warehouse_id),'[]') into v_rows from (
        select sku,product_name_ar,product_name_en,warehouse_name_ar,warehouse_name_en,warehouse_id,
          quantity_on_hand as qty,inventory_value as value from public.inventory_valuation
        where branch_id=p_branch_id and quantity_on_hand>0
      ) s;
    elsif p_key='inventoryItems' then
      select coalesce(jsonb_agg(to_jsonb(s) order by s.value desc,s.sku),'[]') into v_rows from (
        select sku,product_name_ar,product_name_en,sum(quantity_on_hand) as qty,sum(inventory_value) as value
        from public.inventory_valuation where branch_id=p_branch_id and quantity_on_hand>0
        group by product_id,sku,product_name_ar,product_name_en
      ) s;
    else
      with stock as (select product_id,sum(quantity_on_hand) as qty,sum(inventory_value) as value
        from public.inventory_valuation where branch_id=p_branch_id group by product_id)
      select coalesce(jsonb_agg(to_jsonb(s) order by s.qty,s.sku),'[]') into v_rows from (
        select p.sku,p.name_ar as product_name_ar,p.name_en as product_name_en,
          coalesce(s.qty,0) as qty,p.reorder_level as reorder,coalesce(s.value,0) as value
        from public.products p left join stock s on s.product_id=p.id
        where p.organization_id=v_org and p.is_active and p.reorder_level>0 and coalesce(s.qty,0)<=p.reorder_level
      ) s;
    end if;
  elsif p_key in ('revenue','net','cashIn','cashOut','expenses','netCash','grossMargin') then
    with accounts as materialized (select * from public.dashboard_journal_account_totals(p_branch_id,p_from,p_to)),
    treasury as (
      select gl_account_id as id from public.cash_boxes where branch_id=p_branch_id and is_active
      union select gl_account_id from public.bank_accounts where branch_id=p_branch_id and is_active and wallet_account_id is null
    ), totals as (
      select coalesce(sum(period_credit-period_debit) filter(where account_type='revenue'),0) as revenue,
        coalesce(sum(period_debit-period_credit) filter(where account_type='cost_of_sales'),0) as costs,
        coalesce(sum(period_debit-period_credit) filter(where account_type='expense'),0) as expenses from accounts
    ), result as (
      select account_code as code,account_name_ar,account_name_en,
        case when p_key='revenue' then period_credit-period_debit
          when p_key='expenses' then period_debit-period_credit
          when p_key='cashIn' then period_debit when p_key='cashOut' then period_credit
          else period_debit-period_credit end as value,
        period_debit as inflow,period_credit as outflow,period_debit-period_credit as net
      from accounts where (p_key='revenue' and account_type='revenue') or (p_key='expenses' and account_type='expense')
       or (p_key in ('cashIn','cashOut','netCash') and account_id in (select id from treasury))
    )
    select case when p_key in ('net','grossMargin') then
      jsonb_build_array(jsonb_build_object('item','revenue','value',t.revenue),
       jsonb_build_object('item','costs','value',-t.costs))
       || case when p_key='net' then jsonb_build_array(jsonb_build_object('item','expenses','value',-t.expenses),
          jsonb_build_object('item','net','value',t.revenue-t.costs-t.expenses))
         else jsonb_build_array(jsonb_build_object('item','gross','value',t.revenue-t.costs)) end
      else coalesce((select jsonb_agg(to_jsonb(r) order by r.value desc,r.code) from result r
        where p_key not in ('cashIn','cashOut') or r.value<>0),'[]') end
    into v_rows from totals t;
  elsif p_key in ('overdue','dueSoon','overdueSales','overduePurchases') then
    select coalesce(jsonb_agg(to_jsonb(s) order by s.date desc,s.number),'[]') into v_rows from (
      select d.document_number as number,d.document_date as date,d.due_date as due,d.currency_code as currency,
        p.name_ar as party_ar,p.name_en as party_en,d.remaining,d.remaining*coalesce(nullif(d.exchange_rate,0),1) as base
      from public.dashboard_invoice_outstanding(p_branch_id,v_asof) d left join public.parties p on p.id=d.party_id
      where d.document_type=case when p_key='overduePurchases' then 'purchase_invoice' else 'sales_invoice' end
       and d.remaining>0.005 and ((p_key='dueSoon' and d.due_date between v_asof and v_asof+7)
       or (p_key<>'dueSoon' and d.due_date<v_asof))
    ) s;
  elsif p_key in ('salesReturns','purchaseReturns','periodMoves') then
    with returns as (
      select 'sales_return' as type,r.return_number as number,r.return_date as date,r.party_id,r.currency_code as currency,
       r.total_amount as total,r.total_amount*coalesce(nullif(r.exchange_rate,0),1) as base
       from public.sales_returns r where r.branch_id=p_branch_id and r.status='posted'
      union all
      select 'purchase_return',r.return_number,r.return_date,r.party_id,r.currency_code,r.total_amount,
       r.total_amount*coalesce(nullif(r.exchange_rate,0),1) from public.purchase_returns r where r.branch_id=p_branch_id and r.status='posted'
    ), movements as (
      select r.type,r.number,r.date,r.party_id,r.currency,r.total,r.base from returns r
       where (p_key='periodMoves' or (p_key='salesReturns' and r.type='sales_return') or (p_key='purchaseReturns' and r.type='purchase_return'))
      union all
      select d.document_type,d.document_number,d.document_date,d.party_id,d.currency_code,d.total,d.total
       from public.dashboard_invoice_list(p_branch_id,null,null,p_from,p_to) d where p_key='periodMoves'
    )
    select coalesce(jsonb_agg(to_jsonb(s) order by s.date desc,s.number),'[]') into v_rows from (
      select m.type,m.number,m.date,p.name_ar as party_ar,p.name_en as party_en,m.currency,m.total,m.base
      from movements m left join public.parties p on p.id=m.party_id
      where (p_from is null or m.date>=p_from) and (p_to is null or m.date<=p_to)
    ) s;
  elsif p_key in ('receivables','payables','working') then
    select coalesce(jsonb_agg(to_jsonb(s) order by abs(s.balance) desc,s.code),'[]') into v_rows from (
      select p.party_code as code,p.name_ar as party_ar,p.name_en as party_en,p.party_kind as kind,
       case when p_key='payables' then -b.balance else b.balance end as balance,greatest(b.balance,0) as receivables,greatest(-b.balance,0) as payables
      from public.party_balances(v_org,v_asof) b join public.parties p on p.id=b.party_id
      where abs(b.balance)>0.005 and (p_key='working' or (p_key='receivables' and b.balance>0) or (p_key='payables' and b.balance<0))
    ) s;
  elsif p_key='openOrders' then
    with orders as (
      select 'internal' as source,o.order_number as number,o.product_id,o.planned_quantity as qty,o.status,o.created_at as date
       from public.production_orders o where o.branch_id=p_branch_id and o.status in ('draft','released','in_progress','ready_to_receive')
      union all
      select 'subcontract',o.job_number,o.product_id,o.planned_quantity,o.status,o.created_at from public.subcontract_jobs o
       where o.branch_id=p_branch_id and o.status in ('draft','released','in_progress','ready_to_receive')
    )
    select coalesce(jsonb_agg(to_jsonb(s) order by s.date desc),'[]') into v_rows from (
      select o.source,o.number,p.name_ar as product_ar,p.name_en as product_en,o.qty,o.status,o.date
       from orders o left join public.products p on p.id=o.product_id
    ) s;
  elsif p_key in ('manufactured','producedReceipts') then
    select coalesce(jsonb_agg(to_jsonb(s) order by s.date desc,s.number),'[]') into v_rows from (
      select 'internal' as source,o.order_number as number,r.receipt_date as date,r.accepted_quantity as qty,
        r.unit_cost as unit,coalesce(r.accepted_quantity,0)*coalesce(r.unit_cost,0) as total
       from public.production_receipts r join public.production_orders o on o.id=r.production_order_id
       where o.branch_id=p_branch_id and (p_from is null or r.receipt_date>=p_from) and (p_to is null or r.receipt_date<=p_to)
    ) s;
  elsif p_key='stockMovements' then
    select coalesce(jsonb_agg(to_jsonb(s) order by s.date desc,s.id),'[]') into v_rows from (
      select m.id,m.movement_date as date,m.movement_type as type,p.sku,p.name_ar as product_ar,p.name_en as product_en,
       w.name_ar as warehouse_ar,w.name_en as warehouse_en,m.quantity_in as "qtyIn",m.quantity_out as "qtyOut"
      from public.stock_movements m left join public.products p on p.id=m.product_id left join public.warehouses w on w.id=m.warehouse_id
      where m.branch_id=p_branch_id and (p_from is null or m.movement_date>=p_from) and (p_to is null or m.movement_date<=p_to)
    ) s;
  else
    raise exception 'Unknown dashboard detail';
  end if;
  select coalesce(jsonb_object_agg(k,total),'{}') into v_totals from (
    select e.key as k,sum((e.value #>> '{}')::numeric) as total
    from jsonb_array_elements(v_rows) r cross join lateral jsonb_each(r) e
    where jsonb_typeof(e.value)='number' group by e.key
  ) s;
  return query select v_rows,v_totals;
end;
$$;
