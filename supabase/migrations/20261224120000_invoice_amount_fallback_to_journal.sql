-- Manager-imported invoices can carry the amount only in their journal (all
-- 155 posted sales invoices have zero document_lines), so every line-based
-- total silently read 0: party statements, aging, credit limit and per-invoice
-- outstanding. Resolve an invoice amount as the line total, or, when the
-- invoice has no lines, the amount posted on its 1200/2100 control line.
-- Documents with lines keep the exact previous formula.

create or replace function private.document_net_amount(p_document_id uuid)
returns numeric
language sql
stable
security invoker
set search_path = ''
as $fn$
  select coalesce(
    (select greatest(sum(dl.line_total) - max(d.header_discount_amount) + max(d.tax_amount), 0)
       from public.documents d
       join public.document_lines dl on dl.document_id = d.id
      where d.id = p_document_id
      group by d.id),
    (select abs(sum(coalesce(jl.debit, 0) - coalesce(jl.credit, 0)))
       from public.sales_invoices si
       join public.journal_lines jl on jl.journal_id = si.journal_id and jl.account_code = '1200'
      where si.document_id = p_document_id),
    (select abs(sum(coalesce(jl.debit, 0) - coalesce(jl.credit, 0)))
       from public.purchase_invoices pi
       join public.journal_lines jl on jl.journal_id = pi.journal_id and jl.account_code = '2100'
      where pi.document_id = p_document_id),
    0);
$fn$;

revoke all on function private.document_net_amount(uuid) from public, anon;

create or replace function public.party_balances(
  p_organization_id uuid,
  p_as_of_date date
)
returns table(
  party_id uuid,
  balance numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_organization_id is null then
    raise exception 'A valid organization is required' using errcode = '22023';
  end if;
  if not private.has_org_permission(
       array['dashboard.view','sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','purchases.receive','accounting.view','treasury.view','treasury.manage','reports.view','settings.view','settings.manage','parties.view','parties.manage'],
       p_organization_id) then
    raise exception 'Party balance permission required' using errcode = '42501';
  end if;

  return query
  with movements as (
    select d.party_id as mv_party_id,
           case d.document_type
             when 'sales_invoice' then 1
             when 'sales' then 1
             when 'purchase_invoice' then -1
             when 'purchase' then -1
             else 0
           end
           * private.document_net_amount(d.id)
           * (case when d.exchange_rate is null or d.exchange_rate <= 0
                   then 1 else d.exchange_rate end) as mv_amount
    from public.documents d
    where d.organization_id = p_organization_id
      and d.status = 'posted'
      and d.party_id is not null
      and (p_as_of_date is null or d.document_date <= p_as_of_date)
    union all
    select c.party_id,
           case c.document_type
             when 'payment' then 1
             when 'customer_refund' then 1
             when 'receipt' then -1
             when 'supplier_refund' then -1
             else 0
           end
           * coalesce(c.amount, 0)
           * (case when c.exchange_rate is null or c.exchange_rate <= 0
                   then 1 else c.exchange_rate end)
    from public.cash_documents c
    where c.organization_id = p_organization_id
      and c.status = 'posted'
      and c.party_id is not null
      and (p_as_of_date is null or c.document_date <= p_as_of_date)
    union all
    select r.party_id,
           -coalesce(r.total_amount, 0)
           * (case when r.exchange_rate is null or r.exchange_rate <= 0
                   then 1 else r.exchange_rate end)
    from public.sales_returns r
    where r.organization_id = p_organization_id
      and r.status = 'posted'
      and r.party_id is not null
      and (p_as_of_date is null or r.return_date <= p_as_of_date)
    union all
    select r.party_id,
           coalesce(r.total_amount, 0)
           * (case when r.exchange_rate is null or r.exchange_rate <= 0
                   then 1 else r.exchange_rate end)
    from public.purchase_returns r
    where r.organization_id = p_organization_id
      and r.status = 'posted'
      and r.party_id is not null
      and (p_as_of_date is null or r.return_date <= p_as_of_date)
    union all
    select jl.party_id, coalesce(jl.debit, 0) - coalesce(jl.credit, 0)
    from public.journal_lines jl
    join public.journals j
      on j.id = jl.journal_id
     and j.organization_id = p_organization_id
     and j.status = 'posted'
     and (p_as_of_date is null or j.journal_date <= p_as_of_date)
    where jl.account_code in ('1200', '2100')
      and jl.party_id is not null
      and not exists (
        select 1 from public.sales_invoices si where si.journal_id = j.id)
      and not exists (
        select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
      and not exists (
        select 1 from public.cash_documents cd
        where cd.journal_id = j.id and cd.organization_id = p_organization_id)
      and not exists (
        select 1 from public.sales_returns sr
        where sr.journal_id = j.id and sr.organization_id = p_organization_id)
      and not exists (
        select 1 from public.purchase_returns pr
        where pr.journal_id = j.id and pr.organization_id = p_organization_id)
  )
  select m.mv_party_id, coalesce(sum(m.mv_amount), 0)
  from movements m
  where m.mv_party_id is not null
  group by m.mv_party_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.dashboard_invoice_outstanding(p_branch_id uuid, p_as_of_date date)
 RETURNS TABLE(invoice_id uuid, document_type text, party_id uuid, document_date date, due_date date, exchange_rate numeric, invoice_total numeric, remaining numeric, paid_amount numeric, returned_amount numeric, refunded_amount numeric, document_number text, currency_code text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['dashboard.view','sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','purchases.receive','accounting.view','reports.view','treasury.view','treasury.manage'], p_branch_id) then
    raise exception 'Invoice outstanding permission required' using errcode = '42501';
  end if;

  return query
  with docs as (
    select d.*
    from public.documents d
    where d.branch_id = p_branch_id
      and d.status = 'posted'
      and (
        (d.document_type='sales_invoice' and private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id))
        or
        (d.document_type='purchase_invoice' and private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id))
      )
      and (p_as_of_date is null or d.document_date <= p_as_of_date)
  ),
  line_totals as (
    select dl.document_id, coalesce(sum(dl.line_total), 0) as subtotal
    from public.document_lines dl
    join docs d on d.id = dl.document_id
    group by dl.document_id
  ),
  paid as (
    select d.id as invoice_document_id, private.invoice_paid_amount(d.id) as paid_amount
    from docs d
  ),
  returned as (
    select d.id as agg_invoice_id, private.invoice_returned_amount(d.id) as returned_amount
    from docs d
  ),
  returned_totals as (
    select r.agg_invoice_id, coalesce(sum(r.returned_amount), 0) as returned_amount
    from returned r group by r.agg_invoice_id
  ),
  refunded as (
    select d.id as agg_invoice_id, private.invoice_refunded_amount(d.id) as refunded_amount
    from docs d
  ),
  refunded_totals as (
    select r.agg_invoice_id, coalesce(sum(r.refunded_amount), 0) as refunded_amount
    from refunded r group by r.agg_invoice_id
  ),
  base_calc as (
    select d.id, d.branch_id, d.document_type, d.party_id, d.document_date, d.due_date,
           coalesce(nullif(d.exchange_rate, 0), 1) as rate,
           case
             when lt.subtotal is null then private.document_net_amount(d.id)
             else greatest(lt.subtotal - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0)
           end as net_ccy,
           coalesce(p.paid_amount, 0) as voucher_paid_ccy,
           coalesce(rt.returned_amount, 0) as returned_ccy,
           coalesce(rf.refunded_amount, 0) as refunded_ccy,
           d.document_number, d.currency_code
    from docs d
    left join line_totals lt on lt.document_id = d.id
    left join paid p on p.invoice_document_id = d.id
    left join returned_totals rt on rt.agg_invoice_id = d.id
    left join refunded_totals rf on rf.agg_invoice_id = d.id
  ),
  with_before_manual as (
    select *,
           greatest(net_ccy - voucher_paid_ccy - returned_ccy + refunded_ccy, 0) as rem_before_ccy,
           greatest(net_ccy - voucher_paid_ccy - returned_ccy + refunded_ccy, 0)
             * coalesce(nullif(rate, 0), 1) as rem_before_base
    from base_calc
  ),
  manual_pool_keys as (
    select distinct d.branch_id, d.party_id,
      case when d.document_type='sales_invoice' then '1200' else '2100' end as account_code
    from base_calc d
  ),
  manual_pools as (
    select k.branch_id, k.party_id, k.account_code,
      private.invoice_manual_settlement_pool(k.branch_id,k.party_id,k.account_code) as pool_base
    from manual_pool_keys k
  ),
  fifo as (
    select b.*,
           coalesce(m.pool_base, 0) as pool_base,
           coalesce(sum(b.rem_before_base) over (
             partition by b.branch_id, b.party_id, b.document_type
             order by b.document_date asc, b.id asc
             rows between unbounded preceding and 1 preceding), 0) as cum_before_base
    from with_before_manual b
    left join manual_pools m
      on m.branch_id = b.branch_id
     and m.party_id = b.party_id
     and m.account_code = case when b.document_type = 'sales_invoice' then '1200' else '2100' end
  ),
  allocated as (
    select *,
           least(greatest(pool_base - cum_before_base, 0), rem_before_base) as manual_alloc_base
    from fifo
  )
  select
    a.id,
    a.document_type,
    a.party_id,
    a.document_date,
    a.due_date,
    a.rate,
    a.net_ccy,
    greatest(a.net_ccy - a.voucher_paid_ccy - a.manual_alloc_base / a.rate - a.returned_ccy + a.refunded_ccy, 0),
    a.voucher_paid_ccy + a.manual_alloc_base / a.rate,
    a.returned_ccy,
    a.refunded_ccy,
    a.document_number,
    a.currency_code::text
  from allocated a
  order by a.document_date desc;
end;
$function$
;

revoke all on function public.dashboard_invoice_outstanding(uuid,date) from service_role;
