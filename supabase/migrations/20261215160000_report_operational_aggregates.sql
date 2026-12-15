-- Server-side operational report aggregates. The Reports screen previously
-- downloaded every posted document/line/cash document in range and
-- re-aggregated them in the browser per report type. These functions move
-- that aggregation into PostgreSQL with branch (+ date) predicates inside
-- the aggregation, so the client receives only display rows. Every formula
-- replicates the previous browser math exactly (including: sales/purchase
-- report totals exclude tax; aging remainders exclude tax and manual
-- journals; top-products revenue allocates header discount pro-rata per
-- line). Parity is asserted in tests/db/report-aggregates.test.mjs.
-- All functions are security invoker, search_path pinned, authenticated only.

-- ---------------------------------------------------------------------------
-- Shared shape guard pattern per function: authenticated + branch permission.

-- Sales/purchases register totals (amount_base excludes tax, like the screen).
create or replace function public.report_document_totals(
  p_branch_id uuid,
  p_document_type text,
  p_from date default null,
  p_to date default null
)
returns table(
  id uuid,
  document_number text,
  document_date date,
  party_id uuid,
  party_name_ar text,
  party_name_en text,
  amount_base numeric,
  currency_code text,
  exchange_rate numeric,
  status text
)
language plpgsql stable security invoker set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null then raise exception 'A valid branch is required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','sales.view','purchases.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  select d.id,
         d.document_number::text,
         d.document_date,
         d.party_id,
         pa.name_ar,
         pa.name_en,
         greatest(coalesce(sum(dl.line_total), 0) - coalesce(d.header_discount_amount, 0), 0)
           * coalesce(nullif(d.exchange_rate, 0), 1) as amount_base,
         d.currency_code::text,
         coalesce(nullif(d.exchange_rate, 0), 1) as exchange_rate,
         d.status::text
  from public.documents d
  left join public.document_lines dl on dl.document_id = d.id
  left join public.parties pa on pa.id = d.party_id
  where d.branch_id = p_branch_id
    and d.document_type = p_document_type
    and d.status = 'posted'
    and (p_from is null or d.document_date >= p_from)
    and (p_to is null or d.document_date <= p_to)
  group by d.id, d.document_number, d.document_date, d.party_id, pa.name_ar, pa.name_en,
           d.header_discount_amount, d.exchange_rate, d.currency_code, d.status
  order by d.document_date desc, d.id asc;
end;
$function$;

-- Returns register (posted sales + purchase returns).
create or replace function public.report_returns_rows(
  p_branch_id uuid,
  p_from date default null,
  p_to date default null
)
returns table(
  id uuid,
  kind text,
  return_number text,
  return_date date,
  party_id uuid,
  party_name_ar text,
  party_name_en text,
  amount_base numeric,
  status text
)
language plpgsql stable security invoker set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null then raise exception 'A valid branch is required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','sales.view','purchases.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  select r.id, 'sales'::text, r.return_number::text, r.return_date, r.party_id,
         pa.name_ar, pa.name_en,
         r.total_amount * coalesce(nullif(r.exchange_rate, 0), 1), r.status::text
  from public.sales_returns r
  left join public.parties pa on pa.id = r.party_id
  where r.branch_id = p_branch_id and r.status = 'posted'
    and (p_from is null or r.return_date >= p_from)
    and (p_to is null or r.return_date <= p_to)
  union all
  select r.id, 'purchase'::text, r.return_number::text, r.return_date, r.party_id,
         pa.name_ar, pa.name_en,
         r.total_amount * coalesce(nullif(r.exchange_rate, 0), 1), r.status::text
  from public.purchase_returns r
  left join public.parties pa on pa.id = r.party_id
  where r.branch_id = p_branch_id and r.status = 'posted'
    and (p_from is null or r.return_date >= p_from)
    and (p_to is null or r.return_date <= p_to)
  order by return_date desc, id asc;
end;
$function$;

-- Treasury voucher rows (posted cash documents in range).
create or replace function public.report_treasury_rows(
  p_branch_id uuid,
  p_from date default null,
  p_to date default null
)
returns table(
  id uuid,
  document_number text,
  document_date date,
  document_type text,
  payment_method text,
  party_id uuid,
  party_name_ar text,
  party_name_en text,
  amount_base numeric,
  status text
)
language plpgsql stable security invoker set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null then raise exception 'A valid branch is required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','treasury.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  select cd.id, cd.document_number::text, cd.document_date, cd.document_type::text,
         cd.payment_method::text, cd.party_id, pa.name_ar, pa.name_en,
         cd.amount * coalesce(nullif(cd.exchange_rate, 0), 1), cd.status::text
  from public.cash_documents cd
  left join public.parties pa on pa.id = cd.party_id
  where cd.branch_id = p_branch_id and cd.status = 'posted'
    and (p_from is null or cd.document_date >= p_from)
    and (p_to is null or cd.document_date <= p_to)
  order by cd.document_date desc, cd.id desc;
end;
$function$;

-- Daily cash flow grouped by document date.
create or replace function public.report_daily_cash_flow(
  p_branch_id uuid,
  p_from date default null,
  p_to date default null
)
returns table(
  doc_date date,
  inflow_base numeric,
  outflow_base numeric
)
language plpgsql stable security invoker set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null then raise exception 'A valid branch is required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','treasury.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  select cd.document_date,
         coalesce(sum(case when cd.document_type in ('receipt','supplier_refund')
                           then cd.amount * coalesce(nullif(cd.exchange_rate, 0), 1) else 0 end), 0),
         coalesce(sum(case when cd.document_type in ('receipt','supplier_refund') then 0
                           else cd.amount * coalesce(nullif(cd.exchange_rate, 0), 1) end), 0)
  from public.cash_documents cd
  where cd.branch_id = p_branch_id and cd.status = 'posted'
    and (p_from is null or cd.document_date >= p_from)
    and (p_to is null or cd.document_date <= p_to)
  group by cd.document_date
  order by cd.document_date desc;
end;
$function$;

-- Production orders with receipt sums.
create or replace function public.report_production_rows(
  p_branch_id uuid,
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table(
  id uuid,
  order_number text,
  product_id uuid,
  sku text,
  product_name_ar text,
  product_name_en text,
  planned_quantity numeric,
  received_sum numeric,
  accepted_sum numeric,
  rejected_sum numeric,
  status text
)
language plpgsql stable security invoker set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null then raise exception 'A valid branch is required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','production.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  select o.id, o.order_number::text, o.product_id, p.sku::text, p.name_ar, p.name_en,
         o.planned_quantity,
         coalesce(sum(r.received_quantity), 0),
         coalesce(sum(r.accepted_quantity), 0),
         coalesce(sum(r.rejected_quantity), 0),
         o.status::text
  from public.production_orders o
  left join public.products p on p.id = o.product_id
  left join public.production_receipts r on r.production_order_id = o.id
  where o.branch_id = p_branch_id
    and o.status not in ('draft','cancelled')
    and (p_from is null or o.created_at >= p_from)
    and (p_to is null or o.created_at <= p_to)
  group by o.id, o.order_number, o.product_id, p.sku, p.name_ar, p.name_en, o.planned_quantity, o.status, o.created_at
  order by o.created_at desc, o.id asc;
end;
$function$;

-- Subcontracting jobs with receipt sums and base-currency costs.
create or replace function public.report_subcontracting_rows(
  p_branch_id uuid,
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table(
  id uuid,
  job_number text,
  contractor_id uuid,
  contractor_name_ar text,
  contractor_name_en text,
  product_name_ar text,
  product_name_en text,
  planned_quantity numeric,
  received_sum numeric,
  accepted_sum numeric,
  rejected_sum numeric,
  cost_base numeric,
  status text
)
language plpgsql stable security invoker set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null then raise exception 'A valid branch is required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','subcontracting.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  with receipt_sums as (
    select sub.subcontract_job_id, sum(sub.received_quantity) as received_sum,
           sum(sub.accepted_quantity) as accepted_sum, sum(sub.rejected_quantity) as rejected_sum
    from public.subcontract_job_receipts sub
    group by sub.subcontract_job_id
  ),
  cost_sums as (
    select c.subcontract_job_id, sum(c.amount * c.exchange_rate) as cost_sum
    from public.subcontract_job_costs c
    group by c.subcontract_job_id
  )
  select j.id, j.job_number::text, j.subcontractor_id, pa.name_ar, pa.name_en,
         p.name_ar, p.name_en, j.planned_quantity,
         coalesce(rs.received_sum, 0), coalesce(rs.accepted_sum, 0), coalesce(rs.rejected_sum, 0),
         coalesce(j.labor_cost, 0) + coalesce(cs.cost_sum, 0),
         j.status::text
  from public.subcontract_jobs j
  left join public.parties pa on pa.id = j.subcontractor_id
  left join public.products p on p.id = j.product_id
  left join receipt_sums rs on rs.subcontract_job_id = j.id
  left join cost_sums cs on cs.subcontract_job_id = j.id
  where j.branch_id = p_branch_id
    and j.status not in ('draft','cancelled')
    and (p_from is null or j.created_at >= p_from)
    and (p_to is null or j.created_at <= p_to)
  order by j.created_at desc, j.id asc;
end;
$function$;

-- Top parties by document totals (same excl-tax formula as the register).
create or replace function public.report_top_parties(
  p_branch_id uuid,
  p_document_type text,
  p_from date default null,
  p_to date default null
)
returns table(
  party_id uuid,
  party_name_ar text,
  party_name_en text,
  amount_base numeric,
  doc_count bigint
)
language plpgsql stable security invoker set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null then raise exception 'A valid branch is required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','sales.view','purchases.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  select d.party_id, pa.name_ar, pa.name_en,
         coalesce(sum(greatest(coalesce(lt.subtotal, 0) - coalesce(d.header_discount_amount, 0), 0)
                        * coalesce(nullif(d.exchange_rate, 0), 1)), 0) as amount_base,
         count(*)::bigint as doc_count
  from public.documents d
  left join (select dl.document_id, sum(dl.line_total) as subtotal
             from public.document_lines dl group by dl.document_id) lt
    on lt.document_id = d.id
  left join public.parties pa on pa.id = d.party_id
  where d.branch_id = p_branch_id
    and d.document_type = p_document_type
    and d.status = 'posted'
    and (p_from is null or d.document_date >= p_from)
    and (p_to is null or d.document_date <= p_to)
  group by d.party_id, pa.name_ar, pa.name_en
  order by amount_base desc, d.party_id asc nulls last;
end;
$function$;

-- Top products / profitability: quantity and discount-allocated revenue per
-- product, cost at valuation average cost (positive-quantity rows only).
create or replace function public.report_top_products(
  p_branch_id uuid,
  p_from date default null,
  p_to date default null
)
returns table(
  product_id uuid,
  sku text,
  product_name_ar text,
  product_name_en text,
  quantity numeric,
  revenue_base numeric,
  cost_base numeric,
  profit_base numeric
)
language plpgsql stable security invoker set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null then raise exception 'A valid branch is required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','sales.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  with doc_subtotals as (
    select dl.document_id, sum(dl.line_total) as subtotal
    from public.document_lines dl
    join public.documents d on d.id = dl.document_id
    where d.branch_id = p_branch_id and d.document_type = 'sales_invoice' and d.status = 'posted'
      and (p_from is null or d.document_date >= p_from)
      and (p_to is null or d.document_date <= p_to)
    group by dl.document_id
  ),
  avg_costs as (
    select v.product_id,
           case when sum(case when v.quantity_on_hand > 0 then v.quantity_on_hand else 0 end) > 0
                then sum(case when v.quantity_on_hand > 0 then coalesce(v.inventory_value, 0) else 0 end)
                     / sum(case when v.quantity_on_hand > 0 then v.quantity_on_hand else 0 end)
                else 0 end as avg_cost
    from public.inventory_valuation v
    where v.branch_id = p_branch_id
    group by v.product_id
  )
  select dl.product_id, p.sku::text, p.name_ar, p.name_en,
         coalesce(sum(dl.quantity), 0) as quantity,
         coalesce(sum(greatest(dl.line_total - case when coalesce(ds.subtotal, 0) > 0
                       then coalesce(d.header_discount_amount, 0) * dl.line_total / ds.subtotal else 0 end, 0)
                        * coalesce(nullif(d.exchange_rate, 0), 1)), 0) as revenue_base,
         coalesce(sum(dl.quantity), 0) * coalesce(ac.avg_cost, 0) as cost_base,
         coalesce(sum(greatest(dl.line_total - case when coalesce(ds.subtotal, 0) > 0
                       then coalesce(d.header_discount_amount, 0) * dl.line_total / ds.subtotal else 0 end, 0)
                        * coalesce(nullif(d.exchange_rate, 0), 1)), 0)
           - coalesce(sum(dl.quantity), 0) * coalesce(ac.avg_cost, 0) as profit_base
  from public.documents d
  join public.document_lines dl on dl.document_id = d.id
  left join doc_subtotals ds on ds.document_id = d.id
  left join public.products p on p.id = dl.product_id
  left join avg_costs ac on ac.product_id = dl.product_id
  where d.branch_id = p_branch_id
    and d.document_type = 'sales_invoice'
    and d.status = 'posted'
    and (p_from is null or d.document_date >= p_from)
    and (p_to is null or d.document_date <= p_to)
  group by dl.product_id, p.sku, p.name_ar, p.name_en, ac.avg_cost
  order by revenue_base desc, dl.product_id asc;
end;
$function$;

-- Per-invoice remaining for aging reports: excl-tax total minus posted
-- voucher allocations, posted returns, plus posted refund allocations
-- (manual journals excluded, exactly like the previous browser math).
create or replace function public.report_invoice_remaining(
  p_branch_id uuid,
  p_document_type text,
  p_as_of date
)
returns table(
  id uuid,
  document_number text,
  document_date date,
  due_date date,
  party_id uuid,
  party_name_ar text,
  party_name_en text,
  currency_code text,
  exchange_rate numeric,
  remaining_base numeric
)
language plpgsql stable security invoker set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null or p_as_of is null then raise exception 'A valid branch and as-of date are required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','sales.view','purchases.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  with docs as (
    select d.*
    from public.documents d
    where d.branch_id = p_branch_id
      and d.document_type = p_document_type
      and d.status = 'posted'
      and d.document_date <= p_as_of
  ),
  totals as (
    select d.id,
           greatest(coalesce((select sum(dl.line_total) from public.document_lines dl where dl.document_id = d.id), 0)
                    - coalesce(d.header_discount_amount, 0), 0) as net_ccy,
           coalesce((select sum(a.allocated_amount)
                     from public.cash_document_allocations a
                     join public.cash_documents cd on cd.id = a.cash_document_id and cd.status = 'posted'
                     where a.invoice_document_id = d.id), 0) as paid_ccy,
           coalesce((select sum(r.total_amount) from public.sales_returns r
                     where r.sales_invoice_document_id = d.id and r.status = 'posted'), 0)
           + coalesce((select sum(r.total_amount) from public.purchase_returns r
                       where r.purchase_invoice_document_id = d.id and r.status = 'posted'), 0) as returned_ccy,
           coalesce((select sum(ra.allocated_amount)
                     from public.cash_document_return_allocations ra
                     join public.cash_documents cd2 on cd2.id = ra.cash_document_id and cd2.status = 'posted'
                     join public.sales_returns sr on sr.id = ra.sales_return_id and sr.status = 'posted'
                     where sr.sales_invoice_document_id = d.id), 0)
           + coalesce((select sum(ra.allocated_amount)
                       from public.cash_document_return_allocations ra
                       join public.cash_documents cd2 on cd2.id = ra.cash_document_id and cd2.status = 'posted'
                       join public.purchase_returns pr on pr.id = ra.purchase_return_id and pr.status = 'posted'
                       where pr.purchase_invoice_document_id = d.id), 0) as refunded_ccy
    from docs d
  )
  select t.id, t.document_number::text, t.document_date, t.due_date, t.party_id,
         pa.name_ar, pa.name_en, t.currency_code::text,
         coalesce(nullif(t.exchange_rate, 0), 1) as exchange_rate,
         t.remaining_ccy * coalesce(nullif(t.exchange_rate, 0), 1) as remaining_base
  from (
    select d2.id, d2.document_number, d2.document_date, d2.due_date, d2.party_id,
           d2.currency_code, d2.exchange_rate,
           greatest(tt.net_ccy - tt.paid_ccy - tt.returned_ccy + tt.refunded_ccy, 0) as remaining_ccy
    from docs d2
    join totals tt on tt.id = d2.id
  ) t
  left join public.parties pa on pa.id = t.party_id
  where t.remaining_ccy > 0.005
  order by t.document_date desc, t.id desc;
end;
$function$;

revoke all on function public.report_document_totals(uuid,text,date,date) from public, anon;
revoke all on function public.report_returns_rows(uuid,date,date) from public, anon;
revoke all on function public.report_treasury_rows(uuid,date,date) from public, anon;
revoke all on function public.report_daily_cash_flow(uuid,date,date) from public, anon;
revoke all on function public.report_production_rows(uuid,timestamptz,timestamptz) from public, anon;
revoke all on function public.report_subcontracting_rows(uuid,timestamptz,timestamptz) from public, anon;
revoke all on function public.report_top_parties(uuid,text,date,date) from public, anon;
revoke all on function public.report_top_products(uuid,date,date) from public, anon;
revoke all on function public.report_invoice_remaining(uuid,text,date) from public, anon;
grant execute on function public.report_document_totals(uuid,text,date,date) to authenticated;
grant execute on function public.report_returns_rows(uuid,date,date) to authenticated;
grant execute on function public.report_treasury_rows(uuid,date,date) to authenticated;
grant execute on function public.report_daily_cash_flow(uuid,date,date) to authenticated;
grant execute on function public.report_production_rows(uuid,timestamptz,timestamptz) to authenticated;
grant execute on function public.report_subcontracting_rows(uuid,timestamptz,timestamptz) to authenticated;
grant execute on function public.report_top_parties(uuid,text,date,date) to authenticated;
grant execute on function public.report_top_products(uuid,date,date) to authenticated;
grant execute on function public.report_invoice_remaining(uuid,text,date) to authenticated;
