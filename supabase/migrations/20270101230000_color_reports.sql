-- Colour analytics: stock balances per colour and the period flow (purchased, received from
-- production, sold, consumed, returned) split by colour, so the existing inventory reports keep
-- their shape while colour becomes a reportable dimension.
--
-- Both reports read stock_movements only (never a balance column) and resolve the colour with the
-- same expression as public.stock_balances_by_color: catalogue colour, else the recorded legacy
-- text, else 'unclassified'. An item's colour rows therefore always add up to its own balance.

create or replace function public.report_color_display(
  p_branch_id uuid, p_kind text, p_from date, p_to date, p_as_of date, p_currency text
) returns table(rows jsonb, metrics jsonb)
language plpgsql stable security invoker set search_path = ''
as $function$
declare
  v_use_layers boolean := coalesce(p_as_of, current_date) >= current_date;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null then raise exception 'A valid branch is required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','inventory.view','warehouses.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;

  if p_kind = 'colorBalances' then
    return query
    with balance as materialized (
      select
        sm.warehouse_id,
        sm.product_id,
        pv.color_id,
        coalesce(c.name_ar, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_ar,
        coalesce(c.name_en, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_en,
        c.hex_code,
        case
          when pv.color_id is not null then 'catalog'
          when nullif(btrim(coalesce(pv.color_code, '')), '') is not null then 'legacy_text'
          else 'unclassified'
        end as color_source,
        sum(sm.quantity_in - sm.quantity_out) as quantity,
        sum((sm.quantity_in - sm.quantity_out) * sm.unit_cost) as movement_value,
        max(sm.movement_date) as last_movement_date
      from public.stock_movements sm
      left join public.product_variants pv on pv.id = sm.variant_id
      left join public.colors c on c.id = pv.color_id
      where sm.branch_id = p_branch_id
        and (p_as_of is null or sm.movement_date < (p_as_of::timestamptz + interval '1 day'))
      group by sm.warehouse_id, sm.product_id, pv.color_id,
        coalesce(c.name_ar, nullif(btrim(coalesce(pv.color_code, '')), '')),
        coalesce(c.name_en, nullif(btrim(coalesce(pv.color_code, '')), '')),
        c.hex_code,
        case
          when pv.color_id is not null then 'catalog'
          when nullif(btrim(coalesce(pv.color_code, '')), '') is not null then 'legacy_text'
          else 'unclassified'
        end
    ), layer_value as materialized (
      select
        l.warehouse_id,
        l.product_id,
        pv.color_id,
        coalesce(c.name_ar, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_ar,
        coalesce(c.name_en, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_en,
        case
          when pv.color_id is not null then 'catalog'
          when nullif(btrim(coalesce(pv.color_code, '')), '') is not null then 'legacy_text'
          else 'unclassified'
        end as color_source,
        sum(l.quantity_remaining * l.unit_cost) as value
      from public.stock_cost_layers l
      left join public.product_variants pv on pv.id = l.variant_id
      left join public.colors c on c.id = pv.color_id
      where l.branch_id = p_branch_id and l.quantity_remaining > 0
      group by l.warehouse_id, l.product_id, pv.color_id,
        coalesce(c.name_ar, nullif(btrim(coalesce(pv.color_code, '')), '')),
        coalesce(c.name_en, nullif(btrim(coalesce(pv.color_code, '')), '')),
        case
          when pv.color_id is not null then 'catalog'
          when nullif(btrim(coalesce(pv.color_code, '')), '') is not null then 'legacy_text'
          else 'unclassified'
        end
    ), valued as (
      select b.*,
        case when v_use_layers then coalesce(lv.value, 0) else coalesce(b.movement_value, 0) end as value
      from balance b
      left join layer_value lv
        on lv.warehouse_id = b.warehouse_id
       and lv.product_id = b.product_id
       and lv.color_id is not distinct from b.color_id
       and lv.color_name_ar is not distinct from b.color_name_ar
       and lv.color_name_en is not distinct from b.color_name_en
       and lv.color_source = b.color_source
    ), shaped as (
      select v.*, p.sku, p.name_ar as product_name_ar, p.name_en as product_name_en,
             w.code as warehouse_code, w.name_ar as warehouse_name_ar, w.name_en as warehouse_name_en
      from valued v
      join public.products p on p.id = v.product_id
      join public.warehouses w on w.id = v.warehouse_id
      where abs(v.quantity) >= 0.000001 or abs(v.value) >= 0.0001
    ), totals as (
      select count(*) as n, count(distinct product_id) as items,
             coalesce(sum(value), 0) as value, coalesce(sum(quantity), 0) as qty
      from shaped
    )
    select coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.product_id::text || '|' || s.warehouse_id::text || '|' || coalesce(s.color_id::text, s.color_name_ar, 'unclassified'),
        'product_id', s.product_id,
        'warehouse_id', s.warehouse_id,
        'sku', s.sku,
        'product_name_ar', s.product_name_ar,
        'product_name_en', s.product_name_en,
        'warehouse_name_ar', s.warehouse_name_ar,
        'warehouse_name_en', s.warehouse_name_en,
        'color_id', s.color_id,
        'color_name_ar', s.color_name_ar,
        'color_name_en', s.color_name_en,
        'hex_code', s.hex_code,
        'color_source', s.color_source,
        'quantity', s.quantity,
        'value', s.value,
        'last_movement_date', s.last_movement_date
      ) order by s.sku, s.warehouse_code, s.color_name_ar nulls last)
      from shaped s), '[]'::jsonb),
      jsonb_build_object('total', t.value, 'count', t.n,
        'average', coalesce(t.value / nullif(t.n, 0), 0), 'secondary', t.items)
    from totals t;

  elsif p_kind = 'colorFlow' then
    return query
    with scoped as materialized (
      select
        sm.product_id,
        sm.movement_type,
        sm.quantity_in,
        sm.quantity_out,
        pv.color_id,
        coalesce(c.name_ar, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_ar,
        coalesce(c.name_en, nullif(btrim(coalesce(pv.color_code, '')), '')) as color_name_en,
        c.hex_code,
        case
          when pv.color_id is not null then 'catalog'
          when nullif(btrim(coalesce(pv.color_code, '')), '') is not null then 'legacy_text'
          else 'unclassified'
        end as color_source,
        (p_from is null or sm.movement_date >= p_from::timestamptz) as in_period
      from public.stock_movements sm
      left join public.product_variants pv on pv.id = sm.variant_id
      left join public.colors c on c.id = pv.color_id
      where sm.branch_id = p_branch_id
        and (p_to is null or sm.movement_date < (p_to::timestamptz + interval '1 day'))
    ), grouped as (
      select product_id, color_id, color_name_ar, color_name_en, hex_code, color_source,
        sum(case when in_period and movement_type in ('purchase_receipt','purchase_invoice') then quantity_in else 0 end) as purchased,
        sum(case when in_period and movement_type in ('production_receipt','subcontract_receipt','production_return','subcontract_return') then quantity_in else 0 end) as received,
        sum(case when in_period and movement_type in ('sales_issue','sales_invoice') then quantity_out else 0 end) as sold,
        sum(case when in_period and movement_type in ('production_issue','subcontract_sent') then quantity_out else 0 end) as consumed,
        sum(case when in_period and movement_type in ('sales_return','sales_return_in') then quantity_in
                 when in_period and movement_type in ('purchase_return','purchase_return_issue','purchase_return_out') then -quantity_out
                 else 0 end) as returned,
        sum(case when in_period then quantity_in - quantity_out else 0 end) as net,
        sum(quantity_in - quantity_out) as balance
      from scoped
      group by product_id, color_id, color_name_ar, color_name_en, hex_code, color_source
    ), shaped as (
      select g.*, p.sku, p.name_ar as product_name_ar, p.name_en as product_name_en
      from grouped g
      join public.products p on p.id = g.product_id
      where abs(g.net) >= 0.000001 or abs(g.balance) >= 0.000001
    ), totals as (
      select count(*) as n,
             coalesce(sum(purchased), 0) as purchased,
             coalesce(sum(received), 0) as received,
             coalesce(sum(sold), 0) as sold,
             coalesce(sum(consumed), 0) as consumed,
             coalesce(sum(net), 0) as net
      from shaped
    )
    select coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.product_id::text || '|' || coalesce(s.color_id::text, s.color_name_ar, 'unclassified'),
        'product_id', s.product_id,
        'sku', s.sku,
        'product_name_ar', s.product_name_ar,
        'product_name_en', s.product_name_en,
        'color_id', s.color_id,
        'color_name_ar', s.color_name_ar,
        'color_name_en', s.color_name_en,
        'hex_code', s.hex_code,
        'color_source', s.color_source,
        'purchased', s.purchased,
        'received', s.received,
        'sold', s.sold,
        'consumed', s.consumed,
        'returned', s.returned,
        'net', s.net,
        'balance', s.balance
      ) order by s.sku, s.color_name_ar nulls last)
      from shaped s), '[]'::jsonb),
      jsonb_build_object('total', t.sold, 'count', t.n, 'average', t.consumed,
        'secondary', t.purchased, 'extra', t.net)
    from totals t;

  else
    raise exception 'Unsupported colour report kind' using errcode = '22023';
  end if;
end;
$function$;

revoke all on function public.report_color_display(uuid,text,date,date,date,text) from public, anon;
grant execute on function public.report_color_display(uuid,text,date,date,date,text) to authenticated;

-- The report table keeps one entry point: route the two colour kinds and project their totals.
create or replace function public.report_table_display(
  p_branch_id uuid,p_kind text,p_from date,p_to date,p_as_of date,
  p_from_ts timestamptz,p_to_ts timestamptz,p_as_of_ts timestamptz,p_currency text,
  p_ids text[] default null,p_totals_only boolean default false
) returns table(rows jsonb,metrics jsonb,totals jsonb,sections jsonb,currency_count bigint)
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_rows jsonb := '[]'::jsonb;
  v_metrics jsonb := '{}'::jsonb;
  v_totals jsonb;
  v_sections jsonb;
  v_currency_count bigint;
begin
  if p_kind in ('sales','purchases','returns','treasury','topCustomers','topSuppliers','topProducts','profitability') then
    select d.rows,d.metrics into v_rows,v_metrics from public.report_operational_finance_display(p_branch_id,p_kind,p_from,p_to) d;
  elsif p_kind in ('inventory','lowStock','production','subcontracting','movementLedger','payroll') then
    select d.rows,d.metrics into v_rows,v_metrics from public.report_workflow_display(p_branch_id,p_kind,p_from_ts,p_to_ts,p_as_of_ts,p_currency) d;
  elsif p_kind in ('colorBalances','colorFlow') then
    select d.rows,d.metrics into v_rows,v_metrics from public.report_color_display(p_branch_id,p_kind,p_from,p_to,p_as_of,p_currency) d;
  elsif p_kind in ('dailyCashFlow','treasuryBalances','invoiceAllocations') then
    select d.rows,d.metrics into v_rows,v_metrics from public.report_cash_settlement_display(p_branch_id,p_kind,p_from,p_to) d;
  elsif p_kind='partyAging' then
    select d.rows,d.metrics into v_rows,v_metrics from public.report_party_aging_display(p_branch_id,p_as_of) d;
  elsif p_kind in ('arAging','apAging') then
    select d.rows,d.metrics into v_rows,v_metrics from public.report_invoice_aging_display(p_branch_id,
      case when p_kind='arAging' then 'sales_invoice' else 'purchase_invoice' end,p_as_of) d;
  elsif p_kind='cashFlow' then
    select d.rows,d.metrics into v_rows,v_metrics from public.report_cash_flow_display(p_branch_id,coalesce(p_from,'1900-01-01'),p_as_of) d;
  elsif p_kind in ('trialBalance','incomeStatement','balanceSheet','financialPosition') then
    select d.rows,d.metrics into v_rows,v_metrics from public.accounting_statement_display(p_branch_id,coalesce(p_from,'1900-01-01'),p_as_of,
      case when p_kind='trialBalance' then 'trial_balance' when p_kind='incomeStatement' then 'income_statement' else 'balance_sheet' end) d;
  else raise exception 'Unsupported report kind' using errcode='22023';
  end if;
  if p_kind='profitability' then
    select coalesce(jsonb_agg(x||jsonb_build_object('profit_margin',
      (x->>'profit_base')::numeric*100/nullif((x->>'revenue_base')::numeric,0)) order by ord),'[]'::jsonb)
      into v_rows from jsonb_array_elements(v_rows) with ordinality as e(x,ord) where coalesce((x->>'cost_base')::numeric,0)>0;
  end if;
  with projected as materialized (
    select x,case p_kind
      when 'sales' then jsonb_build_object('id',x->>'id','values',jsonb_build_object('amount',coalesce((x->>'amount_base')::numeric,0)))
      when 'purchases' then jsonb_build_object('id',x->>'id','values',jsonb_build_object('amount',coalesce((x->>'amount_base')::numeric,0)))
      when 'returns' then jsonb_build_object('id',(case when x->>'kind'='sales' then 'sales-' else 'purchase-' end)||coalesce(x->>'id',''),'values',jsonb_build_object('amount',coalesce((x->>'amount_base')::numeric,0)))
      when 'treasury' then jsonb_build_object('id',x->>'id','values',jsonb_build_object('amount',coalesce((x->>'amount_base')::numeric,0)))
      when 'payroll' then jsonb_build_object('id',coalesce(x->>'period_id','')||'|'||coalesce(x->>'currency_code',''),'values',jsonb_build_object('amount',coalesce((x->>'amount')::numeric,0)))
      when 'inventory' then jsonb_build_object('id',coalesce(x->>'product_id','')||'|'||coalesce(x->>'warehouse_id',''),'values',jsonb_build_object('quantity',coalesce((x->>'quantity_on_hand')::numeric,0),'value',coalesce((x->>'inventory_value')::numeric,0)))
      when 'colorBalances' then jsonb_build_object('id',coalesce(x->>'id',''),'values',jsonb_build_object('quantity',coalesce((x->>'quantity')::numeric,0),'value',coalesce((x->>'value')::numeric,0)))
      when 'colorFlow' then jsonb_build_object('id',coalesce(x->>'id',''),'values',jsonb_build_object('purchased',coalesce((x->>'purchased')::numeric,0),'received',coalesce((x->>'received')::numeric,0),'sold',coalesce((x->>'sold')::numeric,0),'consumed',coalesce((x->>'consumed')::numeric,0),'returned',coalesce((x->>'returned')::numeric,0),'net',coalesce((x->>'net')::numeric,0),'balance',coalesce((x->>'balance')::numeric,0)))
      when 'production' then jsonb_build_object('id',x->>'id','values',jsonb_build_object('planned',coalesce((x->>'planned_quantity')::numeric,0),'received',coalesce((x->>'received_sum')::numeric,0),'accepted',coalesce((x->>'accepted_sum')::numeric,0),'rejected',coalesce((x->>'rejected_sum')::numeric,0)))
      when 'subcontracting' then jsonb_build_object('id',x->>'id','values',jsonb_build_object('planned',coalesce((x->>'planned_quantity')::numeric,0),'received',coalesce((x->>'received_sum')::numeric,0),'accepted',coalesce((x->>'accepted_sum')::numeric,0),'rejected',coalesce((x->>'rejected_sum')::numeric,0),'cost',coalesce((x->>'cost_base')::numeric,0)))
      when 'topCustomers' then jsonb_build_object('id',coalesce(x->>'party_id',''),'values',jsonb_build_object('quantity',coalesce((x->>'doc_count')::numeric,0),'amount',coalesce((x->>'amount_base')::numeric,0)))
      when 'topSuppliers' then jsonb_build_object('id',coalesce(x->>'party_id',''),'values',jsonb_build_object('quantity',coalesce((x->>'doc_count')::numeric,0),'amount',coalesce((x->>'amount_base')::numeric,0)))
      when 'topProducts' then jsonb_build_object('id',x->>'product_id','values',jsonb_build_object('quantity',coalesce((x->>'quantity')::numeric,0),'amount',coalesce((x->>'revenue_base')::numeric,0)))
      when 'profitability' then jsonb_build_object('id',x->>'product_id','values',jsonb_build_object('quantity',coalesce((x->>'quantity')::numeric,0),'amount',coalesce((x->>'revenue_base')::numeric,0),'cost',coalesce((x->>'cost_base')::numeric,0),'value',coalesce((x->>'profit_base')::numeric,0)))
      when 'partyAging' then jsonb_build_object('id',coalesce(x->>'party_id',''),'values',jsonb_build_object('quantity',coalesce((x->>'document_count')::numeric,0),'inflow',coalesce((x->>'receivable')::numeric,0),'outflow',coalesce((x->>'payable')::numeric,0),'balance',coalesce((x->>'balance')::numeric,0),'value',coalesce((x->>'overdue_base')::numeric,0)))
      when 'dailyCashFlow' then jsonb_build_object('id',x->>'doc_date','values',jsonb_build_object('inflow',coalesce((x->>'inflow_base')::numeric,0),'outflow',coalesce((x->>'outflow_base')::numeric,0),'balance',coalesce((x->>'balance')::numeric,0)))
      when 'lowStock' then jsonb_build_object('id',coalesce(x->>'product_id','')||'|'||coalesce(x->>'warehouse_id',''),'values',jsonb_build_object('quantity',coalesce((x->>'quantity_on_hand')::numeric,0),'balance',coalesce((x->>'reorder_level')::numeric,0),'value',coalesce((x->>'deficit')::numeric,0)))
      when 'movementLedger' then jsonb_build_object('id',x->>'id','values',jsonb_build_object('quantity',coalesce((x->>'quantity_in')::numeric,0),'balance',coalesce((x->>'quantity_out')::numeric,0),'value',coalesce((x->>'value_base')::numeric,0)))
      when 'treasuryBalances' then jsonb_build_object('id',x->>'id','values',jsonb_build_object('balance',coalesce((x->>'balance')::numeric,0)))
      when 'invoiceAllocations' then jsonb_build_object('id',x->>'invoice_document_id','values',jsonb_build_object('amount',coalesce((x->>'invoice_total')::numeric,0),'cashPaid',coalesce((x->>'cash_paid')::numeric,0),'journalPaid',coalesce((x->>'journal_paid')::numeric,0),'returned',coalesce((x->>'returned_amount')::numeric,0),'paid',coalesce((x->>'paid_amount')::numeric,0),'outstanding',coalesce((x->>'outstanding_amount')::numeric,0)))
      when 'arAging' then jsonb_build_object('id',x->>'id','values',jsonb_build_object('amount',coalesce((x->>'remaining_base')::numeric,0)))
      when 'apAging' then jsonb_build_object('id',x->>'id','values',jsonb_build_object('amount',coalesce((x->>'remaining_base')::numeric,0)))
      when 'cashFlow' then jsonb_build_object('id',x->>'account_id','values',jsonb_build_object('opening',coalesce((x->>'opening_balance')::numeric,0),'inflow',coalesce((x->>'cash_inflow')::numeric,0),'outflow',coalesce((x->>'cash_outflow')::numeric,0),'closing',coalesce((x->>'closing_balance')::numeric,0)))
      when 'trialBalance' then jsonb_build_object('id',coalesce(x->>'account_id',x->>'account_code',''),'values',jsonb_build_object('debit',coalesce((x->>'debit')::numeric,0),'credit',coalesce((x->>'credit')::numeric,0),'balance',coalesce((x->>'amount')::numeric,0)))
      when 'incomeStatement' then jsonb_build_object('id',coalesce(x->>'account_id',x->>'account_code',''),'values',jsonb_build_object('amount',coalesce((x->>'amount')::numeric,0)))
      when 'balanceSheet' then jsonb_build_object('id',coalesce(x->>'account_id',x->>'account_code',''),'values',jsonb_build_object('debit',coalesce((x->>'debit')::numeric,0),'credit',coalesce((x->>'credit')::numeric,0),'balance',coalesce((x->>'amount')::numeric,0)))
      when 'financialPosition' then jsonb_build_object('id',coalesce(x->>'account_id',x->>'account_code',''),'values',jsonb_build_object('debit',coalesce((x->>'debit')::numeric,0),'credit',coalesce((x->>'credit')::numeric,0),'balance',coalesce((x->>'amount')::numeric,0)))
      else '{}'::jsonb end as item
    from jsonb_array_elements(v_rows) as e(x)
  ), selected as materialized (
    select x,item from projected where p_ids is null or item->>'id'=any(p_ids)
  ), sums as (
    select e.key,sum((e.value #>> '{}')::numeric) as total
    from selected s cross join lateral jsonb_each(s.item->'values') e group by e.key
  ), section_sums as (
    select case when x->>'category'='revenue' then 'revenue' when x->>'category'<>'revenue' then 'expenses' end as category,
      sum(coalesce((x->>'amount')::numeric,0)) as total
    from selected where p_kind='incomeStatement'
    group by case when x->>'category'='revenue' then 'revenue' when x->>'category'<>'revenue' then 'expenses' end
  )
  select coalesce((select jsonb_object_agg(key,total) from sums),'{}'::jsonb),
    coalesce((select jsonb_object_agg(category,total) from section_sums where category is not null),'{}'::jsonb),
    (select count(distinct x->>'currency_code') from selected)
    into v_totals,v_sections,v_currency_count;
  return query select case when p_totals_only then '[]'::jsonb else coalesce(v_rows,'[]'::jsonb) end,
    coalesce(v_metrics,'{}'::jsonb) || case when p_kind='trialBalance' then
      jsonb_build_object('difference',coalesce((v_metrics->>'total')::numeric,0)-coalesce((v_metrics->>'secondary')::numeric,0)) else '{}'::jsonb end,
    v_totals,v_sections || case when p_kind='incomeStatement' then jsonb_build_object('net',
      coalesce((v_sections->>'revenue')::numeric,0)-coalesce((v_sections->>'expenses')::numeric,0)) else '{}'::jsonb end,v_currency_count;
end;
$$;

revoke execute on function public.report_table_display(uuid,text,date,date,date,timestamptz,timestamptz,timestamptz,text,text[],boolean) from public, anon;
grant execute on function public.report_table_display(uuid,text,date,date,date,timestamptz,timestamptz,timestamptz,text,text[],boolean) to authenticated, service_role;
