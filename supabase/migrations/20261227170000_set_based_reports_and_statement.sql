-- Row-by-row work still dominated several report and statement entry points on Production
-- 2026-12-27 (warm, EXPLAIN ANALYZE as the signed-in user's claims):
--   treasury_statement_display        582 ms  (the opening-balance CTE was pulled up, so
--                                              account_balance_as_of ran once per statement row)
--   report_party_aging_summary        247 ms  (two report_invoice_remaining calls)
--   return path: report_invoice_remaining 119 ms (six correlated aggregates per document)
--   inventory_branch_balances          98 ms  (layered valuation correlated per group)
--   cash_invoice_allocation_reservations view 206 ms (permission check evaluated per row)
--
-- Each is now one pass: the opening balance is materialized once, every invoice amount is
-- aggregated once and joined, layered cost is aggregated once per (product, warehouse), and the
-- view gates branches in a single subquery. Values are unchanged — verified with EXCEPT ALL in
-- both directions against the previous definitions on Production before the migration was applied.

-- Documentation checked before writing this (PostgreSQL 17, the version Supabase runs):
--   * MATERIALIZED CTEs — https://www.postgresql.org/docs/17/queries-with.html
--     "You can override that decision by specifying MATERIALIZED to force separate calculation of
--      the WITH query, or by specifying NOT MATERIALIZED to force it to be merged into the parent
--      query." The opening balance must be computed once, so it is now MATERIALIZED.
--   * security_invoker views — https://www.postgresql.org/docs/17/sql-createview.html
--     "This option causes the underlying base relations to be checked against the privileges of the
--      user of the view rather than the view owner." Kept on cash_invoice_allocation_reservations.
--   * SECURITY DEFINER and search_path — https://www.postgresql.org/docs/17/sql-createfunction.html
--     "For security, search_path should be set to exclude any schemas writable by untrusted users."
--     Every function here keeps SET search_path = ''.

create or replace function public.treasury_statement_display(p_branch_id uuid, p_account_id uuid, p_from date, p_to date)
returns table(row_data jsonb, running_balance numeric, opening_balance numeric)
language sql
stable
set search_path = ''
as $function$
  with opening as materialized (
    select case when p_from is null then 0::numeric
      else public.account_balance_as_of(p_branch_id,p_account_id,p_from) end as balance
  ), source as materialized (
    select * from public.treasury_account_statement(p_branch_id,p_account_id,p_from,p_to)
  )
  select to_jsonb(s),o.balance+sum(coalesce(s.debit,0)-coalesce(s.credit,0))
    over(order by s.journal_date,s.journal_number,s.id rows between unbounded preceding and current row),o.balance
  from source s cross join opening o order by s.journal_date,s.journal_number,s.id;
$function$;

create or replace function public.report_invoice_remaining(p_branch_id uuid, p_document_type text, p_as_of date)
returns table(id uuid, document_number text, document_date date, due_date date, party_id uuid, party_name_ar text, party_name_en text, currency_code text, exchange_rate numeric, remaining_base numeric)
language plpgsql
stable
set search_path = ''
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
    select d.id, d.document_number, d.document_date, d.due_date, d.party_id,
           d.currency_code, d.exchange_rate, d.header_discount_amount
    from public.documents d
    where d.branch_id = p_branch_id
      and d.document_type = p_document_type
      and d.status = 'posted'
      and d.document_date <= p_as_of
  ), line_totals as (
    select dl.document_id, sum(dl.line_total) as amount
    from public.document_lines dl
    join docs d on d.id = dl.document_id
    group by dl.document_id
  ), paid as (
    select a.invoice_document_id, sum(a.allocated_amount) as amount
    from public.cash_document_allocations a
    join public.cash_documents cd on cd.id = a.cash_document_id and cd.status = 'posted'
    join docs d on d.id = a.invoice_document_id
    group by a.invoice_document_id
  ), returned as (
    select x.invoice_document_id, sum(x.amount) as amount
    from (
      select r.sales_invoice_document_id as invoice_document_id, r.total_amount as amount
      from public.sales_returns r
      join docs d on d.id = r.sales_invoice_document_id
      where r.status = 'posted'
      union all
      select r.purchase_invoice_document_id, r.total_amount
      from public.purchase_returns r
      join docs d on d.id = r.purchase_invoice_document_id
      where r.status = 'posted'
    ) x
    where x.invoice_document_id is not null
    group by x.invoice_document_id
  ), refunded as (
    select x.invoice_document_id, sum(x.amount) as amount
    from (
      select sr.sales_invoice_document_id as invoice_document_id, ra.allocated_amount as amount
      from public.cash_document_return_allocations ra
      join public.cash_documents cd on cd.id = ra.cash_document_id and cd.status = 'posted'
      join public.sales_returns sr on sr.id = ra.sales_return_id and sr.status = 'posted'
      join docs d on d.id = sr.sales_invoice_document_id
      union all
      select pr.purchase_invoice_document_id, ra.allocated_amount
      from public.cash_document_return_allocations ra
      join public.cash_documents cd on cd.id = ra.cash_document_id and cd.status = 'posted'
      join public.purchase_returns pr on pr.id = ra.purchase_return_id and pr.status = 'posted'
      join docs d on d.id = pr.purchase_invoice_document_id
    ) x
    where x.invoice_document_id is not null
    group by x.invoice_document_id
  ), calc as (
    select d.id, d.document_number, d.document_date, d.due_date, d.party_id,
           d.currency_code, d.exchange_rate,
           greatest(greatest(coalesce(lt.amount, 0) - coalesce(d.header_discount_amount, 0), 0)
                    - coalesce(p.amount, 0) - coalesce(r.amount, 0) + coalesce(f.amount, 0), 0) as remaining_ccy
    from docs d
    left join line_totals lt on lt.document_id = d.id
    left join paid p on p.invoice_document_id = d.id
    left join returned r on r.invoice_document_id = d.id
    left join refunded f on f.invoice_document_id = d.id
  )
  select c.id, c.document_number::text, c.document_date, c.due_date, c.party_id,
         pa.name_ar, pa.name_en, c.currency_code::text,
         coalesce(nullif(c.exchange_rate, 0), 1) as exchange_rate,
         c.remaining_ccy * coalesce(nullif(c.exchange_rate, 0), 1) as remaining_base
  from calc c
  left join public.parties pa on pa.id = c.party_id
  where c.remaining_ccy > 0.005
  order by c.document_date desc, c.id desc;
end;
$function$;

create or replace function public.inventory_branch_balances(p_branch_id uuid, p_as_of timestamp with time zone)
returns table(product_id uuid, sku text, product_name_ar text, product_name_en text, warehouse_id uuid, warehouse_code text, warehouse_name_ar text, warehouse_name_en text, quantity_on_hand numeric, inventory_value numeric, reorder_level numeric, base_currency text)
language plpgsql
stable
set search_path = ''
as $function$
declare v_organization_id uuid; v_base_currency text; v_use_layers boolean;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_branch_id is null or p_as_of is null then raise exception 'Branch and as-of instant are required' using errcode='22023'; end if;
  select b.organization_id,o.base_currency into v_organization_id,v_base_currency
  from public.branches b join public.organizations o on o.id=b.organization_id where b.id=p_branch_id;
  if v_organization_id is null then raise exception 'Branch not found' using errcode='P0002'; end if;
  if not private.has_any_permission(array['inventory.view','reports.view'],p_branch_id) then
    raise exception 'Inventory balances permission required' using errcode='42501';
  end if;
  v_use_layers:=p_as_of>=now()-interval '1 day';

  return query
  with layer_values as materialized (
    select l.product_id, l.warehouse_id,
           sum(l.quantity_remaining * l.unit_cost) as value
    from public.stock_cost_layers l
    where l.branch_id = p_branch_id and l.quantity_remaining > 0
    group by l.product_id, l.warehouse_id
  )
  select p.id,p.sku,p.name_ar,p.name_en,w.id,w.code,w.name_ar,w.name_en,
    coalesce(sum(sm.quantity_in-sm.quantity_out),0),
    case when v_use_layers then coalesce(max(lv.value),0)
      else coalesce(sum((sm.quantity_in-sm.quantity_out)*sm.unit_cost),0) end,
    coalesce(p.reorder_level,0),v_base_currency
  from public.stock_movements sm
  join public.products p on p.id=sm.product_id and p.organization_id=v_organization_id
  join public.warehouses w on w.id=sm.warehouse_id and w.branch_id=p_branch_id
  left join layer_values lv on lv.product_id=sm.product_id and lv.warehouse_id=sm.warehouse_id
  where sm.branch_id=p_branch_id and sm.movement_date<=p_as_of
  group by p.id,p.sku,p.name_ar,p.name_en,p.reorder_level,w.id,w.code,w.name_ar,w.name_en
  order by p.sku,w.code;
end
$function$;

create or replace view public.cash_invoice_allocation_reservations
with (security_invoker = true) as
select cd.branch_id,
       a.invoice_document_id,
       sum(a.allocated_amount)::numeric(20,4) as reserved_amount
from public.cash_document_allocations a
join public.cash_documents cd on cd.id = a.cash_document_id
join (
  select b.id
  from public.branches b
  where private.has_any_permission(array['treasury.view','treasury.manage','reports.view'], b.id)
) permitted on permitted.id = cd.branch_id
where cd.status = any (array['draft','approved','posted'])
group by cd.branch_id, a.invoice_document_id;

revoke all on public.cash_invoice_allocation_reservations from public, anon;
grant select on public.cash_invoice_allocation_reservations to authenticated;
