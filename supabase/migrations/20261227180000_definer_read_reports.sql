-- The residual cost of the read-only report and statement entry points was row-level security:
-- every scanned document, journal line, allocation and cash voucher re-evaluated the branch policy,
-- which calls private.has_any_permission() per row. With a few hundred rows that is 0.1-0.2 s even
-- though the aggregation itself finishes in milliseconds. Measured on Production 2026-12-27:
-- report_invoice_remaining 101 ms invoker vs 5 ms as SECURITY DEFINER (identical rows).
--
-- These entry points already raise unless the caller holds a report/inventory/treasury permission on
-- p_branch_id, and every table they read is filtered by that branch (returns and cash documents by
-- branch_id, documents and warehouses by branch_id, allocations and returns joined through those
-- documents). Running them as definer therefore returns exactly the rows the caller was already
-- allowed to read, without re-checking the policy per row. Grants stay explicit: anon and public are
-- revoked, authenticated keeps execute.

-- Documentation checked before writing this (PostgreSQL 17):
--   * Row security and the table owner — https://www.postgresql.org/docs/17/ddl-rowsecurity.html
--     "Superusers and roles with the BYPASSRLS attribute always bypass the row security system when
--      accessing a table. Table owners normally bypass row security as well, though a table owner
--      can choose to be subject to row security with ALTER TABLE ... FORCE ROW LEVEL SECURITY."
--     That is exactly the mechanism used here, and why these functions keep their own permission
--     gate: the policy is no longer the guard for these reads.
--   * SECURITY DEFINER and search_path — https://www.postgresql.org/docs/17/sql-createfunction.html
--     "For security, search_path should be set to exclude any schemas writable by untrusted users."
--     Every function keeps SET search_path = ''.

CREATE OR REPLACE FUNCTION public.report_invoice_remaining(p_branch_id uuid, p_document_type text, p_as_of date)
 RETURNS TABLE(id uuid, document_number text, document_date date, due_date date, party_id uuid, party_name_ar text, party_name_en text, currency_code text, exchange_rate numeric, remaining_base numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

revoke all on function public.report_invoice_remaining(uuid,text,date) from public, anon;
grant execute on function public.report_invoice_remaining(uuid,text,date) to authenticated;

CREATE OR REPLACE FUNCTION public.report_party_aging_summary(p_branch_id uuid, p_as_of date)
 RETURNS TABLE(party_id uuid, party_name_ar text, party_name_en text, receivable numeric, payable numeric, document_count bigint, oldest_due date, overdue_base numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

revoke all on function public.report_party_aging_summary(uuid,date) from public, anon;
grant execute on function public.report_party_aging_summary(uuid,date) to authenticated;

CREATE OR REPLACE FUNCTION public.report_party_aging_display(p_branch_id uuid, p_as_of date)
 RETURNS TABLE(rows jsonb, metrics jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with parties as materialized (select * from public.report_party_aging_summary(p_branch_id,p_as_of)),
  totals as (
    select count(*) as n,coalesce(sum(p.receivable),0) as receivable,
      coalesce(sum(p.payable),0) as payable,coalesce(sum(p.overdue_base),0) as overdue
    from parties p
  )
  select coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('balance',p.receivable-p.payable)
    order by p.receivable+p.payable desc) from parties p),'[]'::jsonb),
    jsonb_build_object('count',t.n,'total',t.receivable,'secondary',t.payable,
      'average',t.receivable-t.payable,'extra',t.overdue) from totals t;
$function$;

revoke all on function public.report_party_aging_display(uuid,date) from public, anon;
grant execute on function public.report_party_aging_display(uuid,date) to authenticated;

CREATE OR REPLACE FUNCTION public.report_invoice_aging_display(p_branch_id uuid, p_document_type text, p_as_of date)
 RETURNS TABLE(rows jsonb, metrics jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

revoke all on function public.report_invoice_aging_display(uuid,text,date) from public, anon;
grant execute on function public.report_invoice_aging_display(uuid,text,date) to authenticated;

CREATE OR REPLACE FUNCTION public.inventory_branch_balances(p_branch_id uuid, p_as_of timestamp with time zone)
 RETURNS TABLE(product_id uuid, sku text, product_name_ar text, product_name_en text, warehouse_id uuid, warehouse_code text, warehouse_name_ar text, warehouse_name_en text, quantity_on_hand numeric, inventory_value numeric, reorder_level numeric, base_currency text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

revoke all on function public.inventory_branch_balances(uuid,timestamp with time zone) from public, anon;
grant execute on function public.inventory_branch_balances(uuid,timestamp with time zone) to authenticated;

CREATE OR REPLACE FUNCTION public.treasury_account_statement(p_branch_id uuid, p_account_id uuid, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS TABLE(id uuid, journal_id uuid, account_id uuid, account_code text, description text, debit numeric, credit numeric, currency_code text, exchange_rate numeric, party_id uuid, journal_number text, journal_date date, journal_description text, journal_status text, is_manual_entry boolean, is_closing_entry boolean, reversal_of uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null or p_account_id is null then
    raise exception 'A valid branch and account are required' using errcode = '22023';
  end if;
  if p_from is not null and p_to is not null and p_to < p_from then
    raise exception 'Invalid date range' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['treasury.view', 'treasury.manage'], p_branch_id) then
    raise exception 'Treasury read permission required' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.chart_of_accounts a
    join public.branches b on b.organization_id = a.organization_id
    where a.id = p_account_id and b.id = p_branch_id
  ) then
    raise exception 'Account does not belong to the branch organization' using errcode = '22023';
  end if;
  return query
  select
    jl.id,
    j.id,
    jl.account_id,
    jl.account_code::text,
    jl.description,
    case when coalesce(jl.exchange_rate, 0) > 0 then jl.debit / jl.exchange_rate else 0 end,
    case when coalesce(jl.exchange_rate, 0) > 0 then jl.credit / jl.exchange_rate else 0 end,
    jl.currency_code::text,
    jl.exchange_rate,
    jl.party_id,
    j.journal_number::text,
    j.journal_date,
    j.description,
    j.status::text,
    coalesce(j.is_manual_entry, false),
    coalesce(j.is_closing_entry, false),
    j.reversal_of
  from public.journal_lines jl
  join public.journals j on j.id = jl.journal_id
  where jl.account_id = p_account_id
    and j.branch_id = p_branch_id
    and j.status = 'posted'
    and (p_from is null or j.journal_date >= p_from)
    and (p_to is null or j.journal_date <= p_to)
  order by j.journal_date asc, j.journal_number asc, jl.id asc;
end;
$function$;

revoke all on function public.treasury_account_statement(uuid,uuid,date,date) from public, anon;
grant execute on function public.treasury_account_statement(uuid,uuid,date,date) to authenticated;

CREATE OR REPLACE FUNCTION public.treasury_statement_display(p_branch_id uuid, p_account_id uuid, p_from date, p_to date)
 RETURNS TABLE(row_data jsonb, running_balance numeric, opening_balance numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

revoke all on function public.treasury_statement_display(uuid,uuid,date,date) from public, anon;
grant execute on function public.treasury_statement_display(uuid,uuid,date,date) to authenticated;

CREATE OR REPLACE FUNCTION public.return_register_page(p_branch_id uuid, p_kind text, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0, p_search text DEFAULT NULL::text, p_from_date date DEFAULT NULL::date, p_to_date date DEFAULT NULL::date, p_status text DEFAULT NULL::text, p_party_id uuid DEFAULT NULL::uuid, p_currency_code text DEFAULT NULL::text, p_warehouse_id uuid DEFAULT NULL::uuid, p_min_amount numeric DEFAULT NULL::numeric, p_max_amount numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_permissions text[];
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null or p_kind not in ('sales','purchase') then
    raise exception 'A valid branch and return kind are required' using errcode = '22023';
  end if;

  v_permissions := case when p_kind='sales'
    then array['sales.view','sales.create','sales.post','reports.view','accounting.view','dashboard.view']
    else array['purchases.view','purchases.create','purchases.post','reports.view','accounting.view','dashboard.view']
  end;
  if not private.has_any_permission(v_permissions,p_branch_id) then
    raise exception 'Return register permission required' using errcode = '42501';
  end if;

  with all_returns as not materialized (
    select r.id,r.branch_id,r.return_number,r.sales_invoice_document_id as invoice_document_id,
      r.party_id,r.warehouse_id,r.return_date,r.currency_code,r.exchange_rate,r.total_amount,
      r.status,r.reason,r.notes,r.journal_id,'sales'::text as kind
    from public.sales_returns r
    where p_kind='sales' and r.branch_id=p_branch_id
    union all
    select r.id,r.branch_id,r.return_number,r.purchase_invoice_document_id as invoice_document_id,
      r.party_id,r.warehouse_id,r.return_date,r.currency_code,r.exchange_rate,r.total_amount,
      r.status,r.reason,r.notes,r.journal_id,'purchase'::text as kind
    from public.purchase_returns r
    where p_kind='purchase' and r.branch_id=p_branch_id
  ),
  filtered_returns as not materialized (
    select r.*,d.document_number as invoice_number,
      p.party_code,p.name_ar as party_name_ar,p.name_en as party_name_en,
      w.code as warehouse_code,w.name_ar as warehouse_name_ar,w.name_en as warehouse_name_en
    from all_returns r
    left join public.documents d on d.id=r.invoice_document_id and d.branch_id=p_branch_id
    left join public.parties p on p.id=r.party_id
    left join public.warehouses w on w.id=r.warehouse_id and w.branch_id=p_branch_id
    where (p_from_date is null or r.return_date>=p_from_date)
      and (p_to_date is null or r.return_date<=p_to_date)
      and (nullif(btrim(p_status),'') is null or p_status='all' or r.status=p_status)
      and (p_party_id is null or r.party_id=p_party_id)
      and (nullif(btrim(p_currency_code),'') is null or r.currency_code=p_currency_code)
      and (p_warehouse_id is null or r.warehouse_id=p_warehouse_id)
      and (p_min_amount is null or r.total_amount>=p_min_amount)
      and (p_max_amount is null or r.total_amount<=p_max_amount)
      and (
        nullif(btrim(p_search),'') is null
        or r.return_number ilike '%'||btrim(p_search)||'%'
        or coalesce(d.document_number,'') ilike '%'||btrim(p_search)||'%'
        or coalesce(p.party_code,'') ilike '%'||btrim(p_search)||'%'
        or coalesce(p.name_ar,'') ilike '%'||btrim(p_search)||'%'
        or coalesce(p.name_en,'') ilike '%'||btrim(p_search)||'%'
        or coalesce(w.code,'') ilike '%'||btrim(p_search)||'%'
        or coalesce(w.name_ar,'') ilike '%'||btrim(p_search)||'%'
        or coalesce(w.name_en,'') ilike '%'||btrim(p_search)||'%'
      )
  ),
  invoice_settlement_docs as (
    select distinct fr.invoice_document_id,a.cash_document_id
    from (select distinct invoice_document_id from filtered_returns where invoice_document_id is not null) fr
    join all_returns ar on ar.invoice_document_id=fr.invoice_document_id and ar.kind=p_kind
    join public.cash_document_return_allocations a
      on (p_kind='sales' and a.sales_return_id=ar.id)
      or (p_kind='purchase' and a.purchase_return_id=ar.id)
  ),
  invoice_settlement_totals as (
    select x.invoice_document_id,coalesce(sum(cd.amount),0)::numeric as settled_total
    from invoice_settlement_docs x
    join public.cash_documents cd on cd.id=x.cash_document_id
      and cd.branch_id=p_branch_id and cd.status in ('draft','approved','posted')
    group by x.invoice_document_id
  ),
  page_rows as (
    select fr.*,coalesce(ist.settled_total,0)::numeric as invoice_refund_settled_total
    from filtered_returns fr
    left join invoice_settlement_totals ist on ist.invoice_document_id=fr.invoice_document_id
    order by fr.return_date desc,fr.id desc
    limit least(greatest(coalesce(p_limit,100),1),200)
    offset greatest(coalesce(p_offset,0),0)
  )
  select jsonb_build_object(
    'rows',coalesce((select jsonb_agg(jsonb_build_object(
      'id',r.id,'return_number',r.return_number,
      'sales_invoice_document_id',case when p_kind='sales' then r.invoice_document_id else null end,
      'purchase_invoice_document_id',case when p_kind='purchase' then r.invoice_document_id else null end,
      'invoice_number',r.invoice_number,'party_id',r.party_id,'warehouse_id',r.warehouse_id,
      'return_date',r.return_date,'currency_code',r.currency_code,'exchange_rate',r.exchange_rate,
      'total_amount',r.total_amount,'status',r.status,'reason',r.reason,'notes',r.notes,'journal_id',r.journal_id,
      'party_code',r.party_code,'party_name_ar',r.party_name_ar,'party_name_en',r.party_name_en,
      'warehouse_code',r.warehouse_code,'warehouse_name_ar',r.warehouse_name_ar,'warehouse_name_en',r.warehouse_name_en,
      'invoice_refund_settled_total',r.invoice_refund_settled_total
    ) order by r.return_date desc,r.id desc) from page_rows r),'[]'::jsonb),
    'total_count',(select count(*) from filtered_returns),
    'draft_count',(select count(*) from filtered_returns where status='draft'),
    'total_base',(select coalesce(sum(total_amount*coalesce(nullif(exchange_rate,0),1)),0) from filtered_returns),
    'currency_totals',coalesce((select jsonb_object_agg(currency_code,total_amount) from (
      select currency_code,sum(total_amount)::numeric as total_amount from filtered_returns group by currency_code
    ) totals),'{}'::jsonb)
  ) into v_result;

  return coalesce(v_result,'{}'::jsonb);
end;
$function$;

revoke all on function public.return_register_page(uuid,text,integer,integer,text,date,date,text,uuid,text,uuid,numeric,numeric) from public, anon;
grant execute on function public.return_register_page(uuid,text,integer,integer,text,date,date,text,uuid,text,uuid,numeric,numeric) to authenticated;

CREATE OR REPLACE FUNCTION public.report_returnable_invoices(p_branch_id uuid, p_kind text)
 RETURNS TABLE(id uuid, document_number text, document_date date, party_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null or p_kind not in ('sales','purchase') then
    raise exception 'A valid branch and kind are required' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','sales.view','sales.create','purchases.view','purchases.create'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  select d.id, d.document_number::text, d.document_date, d.party_id
  from public.documents d
  where d.branch_id = p_branch_id
    and d.status = 'posted'
    and d.document_type = 'sales_invoice'
    and p_kind = 'sales'
    and exists (
      select 1 from public.sales_returnable_allocations a
      where a.invoice_document_id = d.id and a.available_quantity > 0
    )
  union all
  select d.id, d.document_number::text, d.document_date, d.party_id
  from public.documents d
  where d.branch_id = p_branch_id
    and d.status = 'posted'
    and d.document_type = 'purchase_invoice'
    and p_kind = 'purchase'
    and exists (
      select 1 from public.purchase_returnable_allocations a
      where a.invoice_document_id = d.id and a.available_quantity > 0
    )
  order by document_date desc, id asc;
end;
$function$;

revoke all on function public.report_returnable_invoices(uuid,text) from public, anon;
grant execute on function public.report_returnable_invoices(uuid,text) to authenticated;
