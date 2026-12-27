-- Opening a document from the dashboard walked two waves of small requests (header, lines,
-- party, products, variants, units, settlement, invoice meta, cash vouchers, returns, source
-- order, warehouses). Every one of them answers in tens of milliseconds, so the wait was the
-- round trips, not the work. One bundle RPC now resolves the whole panel in a single call.
--
-- SECURITY INVOKER on purpose: the panel shows exactly the rows the caller may read, so row
-- level security stays in force for the header, lines, allocations and vouchers.
--
-- p_branch_id is the caller's active branch: Manager-imported documents carry no branch_id of
-- their own, so the settlement helper (which is branch scoped) needs the caller's branch exactly
-- as the panel passed it before.
create or replace function public.document_detail_bundle(p_document_id uuid, p_branch_id uuid default null)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  with doc as (
    select d.id, d.document_number, d.document_type, d.document_date, d.due_date, d.status,
           d.party_id, d.branch_id, d.currency_code, d.exchange_rate, d.notes,
           d.header_discount_amount, d.header_discount_rate
    from public.documents d
    where d.id = p_document_id
  ), line_rows as (
    select l.id, l.product_id, l.variant_id, l.quantity, l.unit_price, l.discount_amount,
           l.line_total, l.unit_code, l.conversion_to_base, l.received_quantity,
           l.accepted_quantity, l.rejected_quantity, l.legacy_source_item_name
    from public.document_lines l
    where l.document_id = p_document_id
  ), meta as (
    select si.warehouse_id, si.sales_order_id as order_id
    from public.sales_invoices si where si.document_id = p_document_id
    union all
    select pi.warehouse_id, pi.purchase_order_id
    from public.purchase_invoices pi where pi.document_id = p_document_id
  ), allocations as (
    select a.cash_document_id, a.allocated_amount
    from public.cash_document_allocations a
    where a.invoice_document_id = p_document_id
      and exists (select 1 from doc where doc.status = 'posted')
  ), return_rows as (
    select sr.return_number, sr.return_date, sr.total_amount, sr.currency_code, sr.status
    from public.sales_returns sr
    where sr.sales_invoice_document_id = p_document_id
      and exists (select 1 from doc where doc.status = 'posted' and doc.document_type = 'sales_invoice')
    union all
    select pr.return_number, pr.return_date, pr.total_amount, pr.currency_code, pr.status
    from public.purchase_returns pr
    where pr.purchase_invoice_document_id = p_document_id
      and exists (select 1 from doc where doc.status = 'posted' and doc.document_type = 'purchase_invoice')
  ), warehouse_ids as (
    select sm.warehouse_id from public.stock_movements sm
    where sm.source_document_id = p_document_id and sm.warehouse_id is not null
    union
    select m.warehouse_id from meta m where m.warehouse_id is not null
  )
  select case when not exists (select 1 from doc) then null else jsonb_build_object(
    'document', (select to_jsonb(d) from doc d),
    'party', (select to_jsonb(p) from public.parties p where p.id = (select party_id from doc)),
    'lines', coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from line_rows l), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'sku', p.sku, 'name_ar', p.name_ar, 'name_en', p.name_en))
      from public.products p where p.id in (select product_id from line_rows)), '[]'::jsonb),
    'variants', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'size_code', v.size_code, 'color_code', v.color_code))
      from public.product_variants v where v.id in (select variant_id from line_rows where variant_id is not null)), '[]'::jsonb),
    'units', coalesce((select jsonb_agg(jsonb_build_object('code', u.code, 'name_ar', u.name_ar, 'name_en', u.name_en))
      from public.units_of_measure u where u.code in (select unit_code from line_rows where unit_code is not null)), '[]'::jsonb),
    -- The settlement helper raises unless the caller may view invoice settlement; the panel used
    -- to hide that section on error, so a caller without it gets null instead of a failed bundle.
    'settlement', case
      when auth.uid() is null then null
      when not private.has_any_permission(array['sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','treasury.view','treasury.manage','dashboard.view','reports.view','accounting.view'], coalesce((select branch_id from doc), p_branch_id)) then null
      else (select to_jsonb(s) from public.invoice_settlement_for_branch(
        coalesce((select branch_id from doc), p_branch_id), (select party_id from doc), array[p_document_id]) s limit 1)
    end,
    'meta', (select jsonb_build_object('warehouse_id', m.warehouse_id, 'order_id', m.order_id) from meta m limit 1),
    'allocations', coalesce((select jsonb_agg(to_jsonb(a)) from allocations a), '[]'::jsonb),
    'cash_documents', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'document_number', c.document_number,
      'document_date', c.document_date, 'status', c.status))
      from public.cash_documents c where c.id in (select cash_document_id from allocations)), '[]'::jsonb),
    'returns', coalesce((select jsonb_agg(to_jsonb(r)) from return_rows r), '[]'::jsonb),
    'order', (select jsonb_build_object('document_number', o.document_number, 'document_date', o.document_date, 'status', o.status)
      from public.documents o where o.id = (select order_id from meta limit 1)),
    'warehouses', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'code', w.code, 'name_ar', w.name_ar, 'name_en', w.name_en))
      from public.warehouses w where w.id in (select warehouse_id from warehouse_ids)), '[]'::jsonb)
  ) end;
$function$;

revoke all on function public.document_detail_bundle(uuid,uuid) from public, anon;
grant execute on function public.document_detail_bundle(uuid,uuid) to authenticated;
