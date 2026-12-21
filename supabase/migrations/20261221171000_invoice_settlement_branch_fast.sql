-- Set-based replacement for the per-invoice settlement functions. The old
-- function called private.invoice_paid_amount / returned / refunded once per
-- posted invoice, which becomes quadratic with history. This version aggregates
-- allocations and returns once, then runs the same FIFO/manual-pool allocation.
create or replace function public.invoice_settlement_for_branch_fast(
  p_branch_id uuid,
  p_party_id uuid default null,
  p_invoice_ids uuid[] default null,
  p_open_only boolean default false,
  p_limit integer default null,
  p_offset integer default 0
)
returns table(
  invoice_document_id uuid,
  organization_id uuid,
  branch_id uuid,
  document_type text,
  party_id uuid,
  currency_code text,
  document_date date,
  due_date date,
  invoice_total numeric(20,4),
  paid_amount numeric(20,4),
  returned_amount numeric(20,4),
  outstanding_amount numeric(20,4),
  payment_status text,
  journal_settled_amount numeric(20,4)
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_can_sales boolean;
  v_can_purchases boolean;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','treasury.view','treasury.manage','dashboard.view','reports.view','accounting.view'], p_branch_id) then
    raise exception 'Invoice settlement permission required' using errcode = '42501';
  end if;
  v_can_sales := private.has_any_permission(array['sales.view','sales.create','sales.post'], p_branch_id);
  v_can_purchases := private.has_any_permission(array['purchases.view','purchases.create','purchases.post'], p_branch_id);

  return query
  with scoped_parties as (
    select distinct d0.party_id as party_id
    from public.documents d0
    where p_invoice_ids is not null
      and d0.id = any (p_invoice_ids)
      and d0.branch_id = p_branch_id
      and d0.party_id is not null
  ),
  all_docs as (
    select d.*
    from public.documents d
    where d.status = 'posted'
      and d.document_type in ('sales_invoice', 'purchase_invoice')
      and d.branch_id = p_branch_id
      and (
        (d.document_type = 'sales_invoice' and v_can_sales)
        or (d.document_type = 'purchase_invoice' and v_can_purchases)
      )
      and (p_party_id is null or d.party_id = p_party_id)
      and (p_invoice_ids is null or d.party_id in (select sp.party_id from scoped_parties sp))
  ),
  line_totals as (
    select dl.document_id, coalesce(sum(dl.line_total), 0) as subtotal
    from public.document_lines dl
    join all_docs d on d.id = dl.document_id
    group by dl.document_id
  ),
  voucher_paid as (
    select d.id as invoice_document_id,
      coalesce(sum(a.allocated_amount) filter (where cd.id is not null), 0) as paid_amount
    from all_docs d
    left join public.cash_document_allocations a on a.invoice_document_id = d.id
    left join public.cash_documents cd
      on cd.id = a.cash_document_id
     and cd.status = 'posted'
     and cd.branch_id = d.branch_id
     and cd.organization_id = d.organization_id
     and (
       (d.document_type = 'sales_invoice' and cd.document_type = 'receipt')
       or (d.document_type = 'purchase_invoice' and cd.document_type = 'payment')
     )
    group by d.id
  ),
  returned_rows as (
    select sr.sales_invoice_document_id as invoice_id, sr.total_amount, sr.branch_id, sr.organization_id
    from public.sales_returns sr
    where sr.status = 'posted'
    union all
    select pr.purchase_invoice_document_id, pr.total_amount, pr.branch_id, pr.organization_id
    from public.purchase_returns pr
    where pr.status = 'posted'
  ),
  returned_totals as (
    select d.id as invoice_document_id, coalesce(sum(r.total_amount), 0) as returned_amount
    from all_docs d
    left join returned_rows r
      on r.invoice_id = d.id
     and r.branch_id = d.branch_id
     and r.organization_id = d.organization_id
    group by d.id
  ),
  refunded_rows as (
    select sr.sales_invoice_document_id as invoice_id, a.allocated_amount, sr.branch_id, sr.organization_id
    from public.cash_document_return_allocations a
    join public.cash_documents cd
      on cd.id = a.cash_document_id
     and cd.status = 'posted'
     and cd.document_type = 'customer_refund'
    join public.sales_returns sr
      on sr.id = a.sales_return_id
     and sr.status = 'posted'
    union all
    select pr.purchase_invoice_document_id, a.allocated_amount, pr.branch_id, pr.organization_id
    from public.cash_document_return_allocations a
    join public.cash_documents cd
      on cd.id = a.cash_document_id
     and cd.status = 'posted'
     and cd.document_type = 'supplier_refund'
    join public.purchase_returns pr
      on pr.id = a.purchase_return_id
     and pr.status = 'posted'
  ),
  refunded_totals as (
    select d.id as invoice_document_id, coalesce(sum(r.allocated_amount), 0) as refunded_amount
    from all_docs d
    left join refunded_rows r
      on r.invoice_id = d.id
     and r.branch_id = d.branch_id
     and r.organization_id = d.organization_id
    group by d.id
  ),
  base_calc as (
    select d.id,
      d.organization_id,
      d.branch_id,
      d.document_type,
      d.party_id,
      d.currency_code,
      d.document_date,
      d.due_date,
      coalesce(nullif(d.exchange_rate, 0), 1) as rate,
      greatest(
        coalesce(lt.subtotal, 0)
        - coalesce(d.header_discount_amount, 0)
        + coalesce(d.tax_amount, 0)
        + case when d.document_type = 'purchase_invoice'
            then coalesce(public.purchase_invoice_additional_cost_for_document(d.branch_id, d.id), 0)
            else 0 end,
        0
      ) as net_ccy,
      coalesce(vp.paid_amount, 0) as voucher_paid_ccy,
      coalesce(rt.returned_amount, 0) as returned_ccy,
      coalesce(rf.refunded_amount, 0) as refunded_ccy
    from all_docs d
    left join line_totals lt on lt.document_id = d.id
    left join voucher_paid vp on vp.invoice_document_id = d.id
    left join returned_totals rt on rt.invoice_document_id = d.id
    left join refunded_totals rf on rf.invoice_document_id = d.id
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
      case when d.document_type = 'sales_invoice' then '1200' else '2100' end as account_code
    from with_before_manual d
  ),
  manual_pools as (
    select k.branch_id, k.party_id, k.account_code,
      private.invoice_manual_settlement_pool(k.branch_id, k.party_id, k.account_code) as pool_base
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
    a.id as invoice_document_id,
    a.organization_id,
    a.branch_id,
    a.document_type::text,
    a.party_id,
    a.currency_code::text,
    a.document_date,
    a.due_date,
    a.net_ccy::numeric(20,4) as invoice_total,
    least(
      a.voucher_paid_ccy + a.manual_alloc_base / a.rate,
      greatest(a.net_ccy - a.returned_ccy + a.refunded_ccy, 0)
    )::numeric(20,4) as paid_amount,
    least(a.returned_ccy, a.net_ccy)::numeric(20,4) as returned_amount,
    greatest(
      a.net_ccy
      - (a.voucher_paid_ccy + a.manual_alloc_base / a.rate)
      - a.returned_ccy
      + a.refunded_ccy,
      0
    )::numeric(20,4) as outstanding_amount,
    case
      when a.net_ccy <= ((a.voucher_paid_ccy + a.manual_alloc_base / a.rate) + a.returned_ccy - a.refunded_ccy + 0.005) then 'settled'
      when (a.voucher_paid_ccy + a.manual_alloc_base / a.rate) > 0 or a.returned_ccy > 0 then 'partial'
      else 'unpaid'
    end as payment_status,
    (a.manual_alloc_base / a.rate)::numeric(20,4) as journal_settled_amount
  from allocated a
  where (p_invoice_ids is null or a.id = any (p_invoice_ids))
    and (
      (a.document_type = 'sales_invoice' and exists (
        select 1 from public.sales_invoices si where si.document_id = a.id and si.journal_id is not null
      ))
      or (a.document_type = 'purchase_invoice' and exists (
        select 1 from public.purchase_invoices pi where pi.document_id = a.id and pi.journal_id is not null
      ))
    )
    and (coalesce(p_open_only, false) = false
         or greatest(a.net_ccy - (a.voucher_paid_ccy + a.manual_alloc_base / a.rate) - a.returned_ccy + a.refunded_ccy, 0) > 0.005
         or a.returned_ccy > 0.005)
  order by a.document_date desc, a.id asc
  offset coalesce(p_offset, 0)
  limit p_limit;
end;
$function$;

create or replace function public.invoice_settlement_for_branch(
  p_branch_id uuid,
  p_party_id uuid default null,
  p_invoice_ids uuid[] default null,
  p_open_only boolean default false,
  p_limit integer default null,
  p_offset integer default 0
)
returns table(
  invoice_document_id uuid,
  organization_id uuid,
  branch_id uuid,
  document_type text,
  party_id uuid,
  currency_code text,
  document_date date,
  due_date date,
  invoice_total numeric(20,4),
  paid_amount numeric(20,4),
  returned_amount numeric(20,4),
  outstanding_amount numeric(20,4),
  payment_status text,
  journal_settled_amount numeric(20,4)
)
language sql
stable
security definer
set search_path = ''
as $function$
  select * from public.invoice_settlement_for_branch_fast(
    p_branch_id, p_party_id, p_invoice_ids, p_open_only, p_limit, p_offset
  );
$function$;

revoke all on function public.invoice_settlement_for_branch_fast(uuid,uuid,uuid[],boolean,integer,integer) from public, anon;
grant execute on function public.invoice_settlement_for_branch_fast(uuid,uuid,uuid[],boolean,integer,integer) to authenticated;
revoke all on function public.invoice_settlement_for_branch(uuid,uuid,uuid[],boolean,integer,integer) from public, anon;
grant execute on function public.invoice_settlement_for_branch(uuid,uuid,uuid[],boolean,integer,integer) to authenticated;
