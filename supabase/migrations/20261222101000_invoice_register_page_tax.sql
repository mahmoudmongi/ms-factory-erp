-- Page-scoped invoice register read: one permission check + only the requested
-- page of documents, instead of the view's per-row permission filter and
-- branch-wide settlement/FIFO work. Amount formulas mirror public.invoice_register.
create index if not exists documents_branch_type_date_id_idx
  on public.documents (branch_id, document_type, document_date desc, id);

drop function if exists public.invoice_register_page(uuid,text,integer,integer);

create or replace function public.invoice_register_page(
  p_branch_id uuid,
  p_document_type text,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table(
  document_id uuid,
  document_number text,
  document_date date,
  status text,
  party_id uuid,
  party_code text,
  party_name_ar text,
  party_name_en text,
  currency_code text,
  due_date date,
  notes text,
  warehouse_id uuid,
  warehouse_name_ar text,
  warehouse_name_en text,
  journal_id uuid,
  header_discount_amount numeric(20,4),
  tax_amount numeric(20,4),
  invoice_total numeric(20,4),
  paid_amount numeric(20,4),
  returned_amount numeric(20,4),
  outstanding_amount numeric(20,4),
  payment_status text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 50), 200));
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if p_document_type = 'sales_invoice' then
    if not private.has_any_permission(array['sales.view','sales.create','sales.post','sales.manage','reports.view'], p_branch_id) then
      raise exception 'Sales invoice register permission required' using errcode = '42501';
    end if;
  elsif p_document_type = 'purchase_invoice' then
    if not private.has_any_permission(array['purchases.view','purchases.create','purchases.receive','purchases.manage','reports.view'], p_branch_id) then
      raise exception 'Purchase invoice register permission required' using errcode = '42501';
    end if;
  else
    raise exception 'A valid invoice type is required' using errcode = '22023';
  end if;

  return query
  with page_docs as (
    select d.*
    from public.documents d
    where d.branch_id = p_branch_id
      and d.document_type = p_document_type
    order by d.document_date desc, d.id asc
    limit v_limit
    offset v_offset
  ),
  page_ids as (
    select coalesce(array_agg(d.id), '{}'::uuid[]) as ids
    from page_docs d
  ),
  line_aggregates as (
    select d.id as document_id,
      coalesce(sum(dl.line_total), 0) as line_subtotal,
      greatest(coalesce(sum(dl.line_total), 0) - coalesce(d.header_discount_amount, 0), 0) as invoice_total
    from page_docs d
    left join public.document_lines dl on dl.document_id = d.id
    group by d.id, d.header_discount_amount
  ),
  settled as (
    select s.*
    from public.invoice_settlement_for_branch(
      p_branch_id,
      null,
      (select ids from page_ids),
      false,
      null,
      0
    ) s
  ),
  purchase_docs as (
    select d.*
    from page_docs d
    where d.document_type = 'purchase_invoice'
      and d.status = 'posted'
      and d.document_number ~ '^[0-9]+$'
  ),
  purchase_companions as (
    select d.id as document_id, d.branch_id, j.id as journal_id
    from purchase_docs d
    join public.journals j
      on j.branch_id = d.branch_id
     and j.status = 'posted'
     and j.journal_number = 'MGRJV-P' || d.document_number
  ),
  purchase_linked_journals as (
    select c.document_id, c.journal_id from purchase_companions c
    union
    select c.document_id, j.id
    from purchase_companions c
    join public.journals j
      on j.reversal_of = c.journal_id
     and j.branch_id = c.branch_id
     and j.status = 'posted'
    union
    select d.id, j.id
    from purchase_docs d
    join purchase_companions c on c.document_id = d.id
    join public.journals j
      on j.branch_id = d.branch_id
     and j.status = 'posted'
     and substring(j.description, '^Reversal of MGRJV-P([0-9]+)[[:space:]]—') = d.document_number
  ),
  purchase_grouped_costs as (
    select l.document_id,
      jl.account_id,
      jl.account_code,
      coalesce(jl.currency_code::text, '') as currency_code,
      sum(coalesce(jl.debit, 0) - coalesce(jl.credit, 0)) as amount
    from purchase_linked_journals l
    join public.journal_lines jl on jl.journal_id = l.journal_id
    group by l.document_id, jl.account_id, jl.account_code, jl.currency_code
    having abs(sum(coalesce(jl.debit, 0) - coalesce(jl.credit, 0))) > 0.005
  ),
  purchase_costs as (
    select d.id as document_id,
      coalesce(sum(g.amount) filter (
        where g.account_code <> '2100'
          and g.account_code <> '6120'
          and (g.currency_code = '' or g.currency_code = d.currency_code::text or d.currency_code is null)
      ), 0) as additional_cost
    from purchase_docs d
    left join purchase_grouped_costs g on g.document_id = d.id
    group by d.id, d.currency_code
  )
  select
    d.id as document_id,
    d.document_number,
    d.document_date,
    d.status,
    d.party_id,
    p.party_code,
    p.name_ar as party_name_ar,
    p.name_en as party_name_en,
    d.currency_code::text,
    d.due_date,
    d.notes,
    coalesce(si.warehouse_id, pi.warehouse_id) as warehouse_id,
    w.name_ar as warehouse_name_ar,
    w.name_en as warehouse_name_en,
    coalesce(si.journal_id, pi.journal_id) as journal_id,
    coalesce(d.header_discount_amount, 0)::numeric(20,4) as header_discount_amount,
    coalesce(d.tax_amount, 0)::numeric(20,4) as tax_amount,
    case
      when d.document_type = 'purchase_invoice' then
        greatest(
          coalesce(
            s.invoice_total,
            coalesce(lines.line_subtotal, 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0),
            0
          ) + coalesce(pc.additional_cost, 0),
          0
        )::numeric(20,4)
      else
        coalesce(s.invoice_total, lines.invoice_total, 0)::numeric(20,4)
    end as invoice_total,
    coalesce(s.paid_amount, 0)::numeric(20,4) as paid_amount,
    coalesce(s.returned_amount, 0)::numeric(20,4) as returned_amount,
    case
      when d.document_type = 'purchase_invoice' then
        greatest(
          coalesce(
            s.outstanding_amount,
            coalesce(lines.line_subtotal, 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0)
          ) + coalesce(pc.additional_cost, 0),
          0
        )::numeric(20,4)
      else
        coalesce(s.outstanding_amount, 0)::numeric(20,4)
    end as outstanding_amount,
    case
      when d.document_type = 'purchase_invoice' and s.invoice_document_id is not null then
        case
          when greatest(coalesce(s.outstanding_amount, 0) + coalesce(pc.additional_cost, 0), 0) <= 0.005 then 'settled'
          when coalesce(s.paid_amount, 0) > 0 or coalesce(s.returned_amount, 0) > 0 then 'partial'
          else 'unpaid'
        end
      else s.payment_status
    end as payment_status
  from page_docs d
  left join public.parties p on p.id = d.party_id
  left join public.sales_invoices si on si.document_id = d.id and d.document_type = 'sales_invoice'
  left join public.purchase_invoices pi on pi.document_id = d.id and d.document_type = 'purchase_invoice'
  left join public.warehouses w on w.id = coalesce(si.warehouse_id, pi.warehouse_id)
  left join settled s on s.invoice_document_id = d.id
  left join line_aggregates lines on lines.document_id = d.id
  left join purchase_costs pc on pc.document_id = d.id
  order by d.document_date desc, d.id asc;
end;
$function$;

revoke all on function public.invoice_register_page(uuid, text, integer, integer) from public, anon;
grant execute on function public.invoice_register_page(uuid, text, integer, integer) to authenticated;

comment on function public.invoice_register_page(uuid, text, integer, integer) is
'Page-scoped invoice register rows: one permission check, page documents only, settlement via invoice_settlement_for_branch, and purchase additional cost scoped to the page.';

revoke all on function public.invoice_register_page(uuid,text,integer,integer) from public,anon;
grant execute on function public.invoice_register_page(uuid,text,integer,integer) to authenticated;
