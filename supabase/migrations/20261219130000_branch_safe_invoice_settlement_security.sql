-- Restore invoker-safe invoice settlement and isolate manual-journal FIFO by branch.
-- This migration supersedes the view/RPC definitions that were re-created without
-- security_invoker and that pooled unlinked control-account journals across branches.
begin;

-- Private settlement helpers keep privileged source tables behind narrow,
-- branch-authorized functions while the public view itself uses invoker RLS.
create or replace function private.invoice_paid_amount(p_invoice_document_id uuid)
returns numeric
language plpgsql stable security definer set search_path = ''
as $function$
declare v_invoice public.documents%rowtype; v_paid numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_invoice from public.documents
  where id=p_invoice_document_id and document_type in ('sales_invoice','purchase_invoice') and status='posted';
  if not found then return 0; end if;
  if v_invoice.document_type='sales_invoice' then
    if not private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],v_invoice.branch_id) then
      raise exception 'You do not have permission to view this invoice settlement' using errcode='42501';
    end if;
    select coalesce(sum(a.allocated_amount),0) into v_paid
    from public.cash_document_allocations a
    join public.cash_documents cd on cd.id=a.cash_document_id
      and cd.status='posted' and cd.document_type='receipt'
      and cd.branch_id=v_invoice.branch_id and cd.organization_id=v_invoice.organization_id
    where a.invoice_document_id=p_invoice_document_id;
  else
    if not private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],v_invoice.branch_id) then
      raise exception 'You do not have permission to view this invoice settlement' using errcode='42501';
    end if;
    select coalesce(sum(a.allocated_amount),0) into v_paid
    from public.cash_document_allocations a
    join public.cash_documents cd on cd.id=a.cash_document_id
      and cd.status='posted' and cd.document_type='payment'
      and cd.branch_id=v_invoice.branch_id and cd.organization_id=v_invoice.organization_id
    where a.invoice_document_id=p_invoice_document_id;
  end if;
  return coalesce(v_paid,0);
end;
$function$;

create or replace function private.invoice_returned_amount(p_invoice_document_id uuid)
returns numeric
language plpgsql stable security definer set search_path = ''
as $function$
declare v_invoice public.documents%rowtype; v_amount numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_invoice from public.documents
  where id=p_invoice_document_id and document_type in ('sales_invoice','purchase_invoice') and status='posted';
  if not found then return 0; end if;
  if v_invoice.document_type='sales_invoice' then
    if not private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],v_invoice.branch_id) then
      raise exception 'You do not have permission to view this invoice settlement' using errcode='42501';
    end if;
    select coalesce(sum(r.total_amount),0) into v_amount
    from public.sales_returns r
    where r.sales_invoice_document_id=p_invoice_document_id
      and r.branch_id=v_invoice.branch_id and r.organization_id=v_invoice.organization_id and r.status='posted';
  else
    if not private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],v_invoice.branch_id) then
      raise exception 'You do not have permission to view this invoice settlement' using errcode='42501';
    end if;
    select coalesce(sum(r.total_amount),0) into v_amount
    from public.purchase_returns r
    where r.purchase_invoice_document_id=p_invoice_document_id
      and r.branch_id=v_invoice.branch_id and r.organization_id=v_invoice.organization_id and r.status='posted';
  end if;
  return coalesce(v_amount,0);
end;
$function$;

create or replace function private.invoice_refunded_amount(p_invoice_document_id uuid)
returns numeric
language plpgsql stable security definer set search_path = ''
as $function$
declare v_invoice public.documents%rowtype; v_amount numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_invoice from public.documents
  where id=p_invoice_document_id and document_type in ('sales_invoice','purchase_invoice') and status='posted';
  if not found then return 0; end if;
  if v_invoice.document_type='sales_invoice' then
    if not private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],v_invoice.branch_id) then
      raise exception 'You do not have permission to view this invoice settlement' using errcode='42501';
    end if;
    select coalesce(sum(a.allocated_amount),0) into v_amount
    from public.cash_document_return_allocations a
    join public.cash_documents cd on cd.id=a.cash_document_id
      and cd.status='posted' and cd.document_type='customer_refund'
      and cd.branch_id=v_invoice.branch_id and cd.organization_id=v_invoice.organization_id
    join public.sales_returns r on r.id=a.sales_return_id
      and r.status='posted' and r.branch_id=v_invoice.branch_id and r.organization_id=v_invoice.organization_id
      and r.sales_invoice_document_id=p_invoice_document_id;
  else
    if not private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],v_invoice.branch_id) then
      raise exception 'You do not have permission to view this invoice settlement' using errcode='42501';
    end if;
    select coalesce(sum(a.allocated_amount),0) into v_amount
    from public.cash_document_return_allocations a
    join public.cash_documents cd on cd.id=a.cash_document_id
      and cd.status='posted' and cd.document_type='supplier_refund'
      and cd.branch_id=v_invoice.branch_id and cd.organization_id=v_invoice.organization_id
    join public.purchase_returns r on r.id=a.purchase_return_id
      and r.status='posted' and r.branch_id=v_invoice.branch_id and r.organization_id=v_invoice.organization_id
      and r.purchase_invoice_document_id=p_invoice_document_id;
  end if;
  return coalesce(v_amount,0);
end;
$function$;

create or replace function private.invoice_manual_settlement_pool(
  p_branch_id uuid, p_party_id uuid, p_account_code text
)
returns numeric
language plpgsql stable security definer set search_path = ''
as $function$
declare v_org_id uuid; v_pool numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_branch_id is null or p_party_id is null or p_account_code not in ('1200','2100') then
    raise exception 'Invalid branch, party or control account for manual settlement' using errcode='22023';
  end if;
  select b.organization_id into v_org_id
  from public.branches b
  where b.id=p_branch_id;
  if not found then raise exception 'Branch not found' using errcode='P0002'; end if;
  if not exists(
    select 1 from public.parties p
    where p.id=p_party_id and p.organization_id=v_org_id
      and (
        (p_account_code='1200' and p.party_kind in ('customer','both'))
        or
        (p_account_code='2100' and p.party_kind in ('supplier','both','subcontractor'))
      )
  ) then
    return 0;
  end if;
  if p_account_code='1200' then
    if not private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id) then
      raise exception 'Sales invoice settlement permission required' using errcode='42501';
    end if;
  else
    if not private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id) then
      raise exception 'Purchase invoice settlement permission required' using errcode='42501';
    end if;
  end if;
  select greatest(case p_account_code
    when '1200' then coalesce(sum(coalesce(jl.credit,0)-coalesce(jl.debit,0)),0)
    when '2100' then coalesce(sum(coalesce(jl.debit,0)-coalesce(jl.credit,0)),0)
    else 0 end,0)
  into v_pool
  from public.journal_lines jl
  join public.journals j on j.id=jl.journal_id
    and j.status='posted' and j.branch_id=p_branch_id and j.organization_id=v_org_id
  where jl.party_id=p_party_id and jl.account_code=p_account_code
    and not exists(select 1 from public.sales_invoices si where si.journal_id=j.id)
    and not exists(select 1 from public.purchase_invoices pi where pi.journal_id=j.id)
    and not exists(select 1 from public.cash_documents cd where cd.journal_id=j.id and cd.organization_id=j.organization_id)
    and not exists(select 1 from public.sales_returns sr where sr.journal_id=j.id and sr.organization_id=j.organization_id)
    and not exists(select 1 from public.purchase_returns pr where pr.journal_id=j.id and pr.organization_id=j.organization_id);
  return coalesce(v_pool,0);
end;
$function$;

revoke all on function private.invoice_paid_amount(uuid) from public,anon;
revoke all on function private.invoice_returned_amount(uuid) from public,anon;
revoke all on function private.invoice_refunded_amount(uuid) from public,anon;
revoke all on function private.invoice_manual_settlement_pool(uuid,uuid,text) from public,anon;
grant execute on function private.invoice_paid_amount(uuid) to authenticated;
grant execute on function private.invoice_returned_amount(uuid) to authenticated;
grant execute on function private.invoice_refunded_amount(uuid) to authenticated;
grant execute on function private.invoice_manual_settlement_pool(uuid,uuid,text) to authenticated;


create or replace function public.dashboard_invoice_outstanding(
  p_branch_id uuid,
  p_as_of_date date
)
returns table(
  invoice_id uuid,
  document_type text,
  party_id uuid,
  document_date date,
  due_date date,
  exchange_rate numeric,
  invoice_total numeric,
  remaining numeric,
  paid_amount numeric,
  returned_amount numeric,
  refunded_amount numeric,
  document_number text,
  currency_code text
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
           greatest(coalesce(lt.subtotal, 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0) as net_ccy,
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
$function$;
revoke all on function public.dashboard_invoice_outstanding(uuid,date) from public,anon;
grant execute on function public.dashboard_invoice_outstanding(uuid,date) to authenticated;

create or replace view public.invoice_settlement_status
with (security_barrier=true, security_invoker=true) as
with all_docs as (
  select d.*
  from public.documents d
  where d.status = 'posted'
    and d.document_type in ('sales_invoice', 'purchase_invoice')
      and (
        (d.document_type='sales_invoice' and private.has_any_permission(array['sales.view','sales.create','sales.post'],d.branch_id))
        or
        (d.document_type='purchase_invoice' and private.has_any_permission(array['purchases.view','purchases.create','purchases.post'],d.branch_id))
      )
),
line_totals as (
  select dl.document_id, coalesce(sum(dl.line_total), 0) as subtotal
  from public.document_lines dl
  join all_docs d on d.id = dl.document_id
  group by dl.document_id
),
voucher_paid as (
  select d.id as invoice_document_id, private.invoice_paid_amount(d.id) as paid_amount
  from all_docs d
),
returned_agg as (
  select d.id as agg_invoice_id, private.invoice_returned_amount(d.id) as returned_amount
  from all_docs d
),
returned_totals as (
  select agg_invoice_id, coalesce(sum(returned_amount), 0) as returned_amount
  from returned_agg group by agg_invoice_id
),
refunded_agg as (
  select d.id as agg_invoice_id, private.invoice_refunded_amount(d.id) as refunded_amount
  from all_docs d
),
refunded_totals as (
  select agg_invoice_id, coalesce(sum(refunded_amount), 0) as refunded_amount
  from refunded_agg group by agg_invoice_id
),
base_calc as (
  select d.id, d.organization_id, d.branch_id, d.document_type, d.party_id,
         d.currency_code, d.document_date, d.due_date,
         coalesce(nullif(d.exchange_rate, 0), 1) as rate,
         greatest(coalesce(lt.subtotal, 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0) as net_ccy,
         coalesce(vp.paid_amount, 0) as voucher_paid_ccy,
         coalesce(rt.returned_amount, 0) as returned_ccy,
         coalesce(rf.refunded_amount, 0) as refunded_ccy
  from all_docs d
  left join line_totals lt on lt.document_id = d.id
  left join voucher_paid vp on vp.invoice_document_id = d.id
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
  select distinct b.branch_id, b.party_id,
    case when b.document_type='sales_invoice' then '1200' else '2100' end as account_code
  from with_before_manual b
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
  a.id as invoice_document_id,
  a.organization_id,
  a.branch_id,
  a.document_type,
  a.party_id,
  a.currency_code,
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
where (
    a.document_type = 'sales_invoice'
      and exists (
        select 1 from public.sales_invoices si
        where si.document_id = a.id and si.journal_id is not null
      )
      and private.has_any_permission(array['sales.view','sales.create','sales.post'], a.branch_id)
    or a.document_type = 'purchase_invoice'
      and exists (
        select 1 from public.purchase_invoices pi
        where pi.document_id = a.id and pi.journal_id is not null
      )
      and private.has_any_permission(array['purchases.view','purchases.create','purchases.post'], a.branch_id)
  );

revoke all on public.invoice_settlement_status from anon,public;
grant select on public.invoice_settlement_status to authenticated;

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
language plpgsql
stable
security invoker
set search_path = ''
as $function$
#variable_conflict use_column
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
        (d.document_type='sales_invoice' and private.has_any_permission(array['sales.view','sales.create','sales.post'],d.branch_id))
        or
        (d.document_type='purchase_invoice' and private.has_any_permission(array['purchases.view','purchases.create','purchases.post'],d.branch_id))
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
    select d.id as invoice_document_id, private.invoice_paid_amount(d.id) as paid_amount
    from all_docs d
  ),
  returned_agg as (
    select d.id as agg_invoice_id, private.invoice_returned_amount(d.id) as returned_amount
    from all_docs d
  ),
  returned_totals as (
    select agg_invoice_id, coalesce(sum(returned_amount), 0) as returned_amount
    from returned_agg group by agg_invoice_id
  ),
  refunded_agg as (
    select d.id as agg_invoice_id, private.invoice_refunded_amount(d.id) as refunded_amount
    from all_docs d
  ),
  refunded_totals as (
    select agg_invoice_id, coalesce(sum(refunded_amount), 0) as refunded_amount
    from refunded_agg group by agg_invoice_id
  ),
  base_calc as (
    select d.id, d.organization_id, d.branch_id, d.document_type, d.party_id,
           d.currency_code, d.document_date, d.due_date,
           coalesce(nullif(d.exchange_rate, 0), 1) as rate,
           greatest(coalesce(lt.subtotal, 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0) as net_ccy,
           coalesce(vp.paid_amount, 0) as voucher_paid_ccy,
           coalesce(rt.returned_amount, 0) as returned_ccy,
           coalesce(rf.refunded_amount, 0) as refunded_ccy
    from all_docs d
    left join line_totals lt on lt.document_id = d.id
    left join voucher_paid vp on vp.invoice_document_id = d.id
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
    from with_before_manual d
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
  ),
  settled as (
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
    where (
        a.document_type = 'sales_invoice'
          and exists (
            select 1 from public.sales_invoices si
            where si.document_id = a.id and si.journal_id is not null
          )
          and private.has_any_permission(array['sales.view','sales.create','sales.post'], a.branch_id)
        or a.document_type = 'purchase_invoice'
          and exists (
            select 1 from public.purchase_invoices pi
            where pi.document_id = a.id and pi.journal_id is not null
          )
          and private.has_any_permission(array['purchases.view','purchases.create','purchases.post'], a.branch_id)
      )
  )
  select s.*
  from settled s
  where (p_invoice_ids is null or s.invoice_document_id = any (p_invoice_ids))
    and (coalesce(p_open_only, false) = false
         or s.outstanding_amount > 0.005
         or s.returned_amount > 0.005)
  order by s.document_date desc, s.invoice_document_id asc
  offset coalesce(p_offset, 0)
  limit p_limit;
end;
$function$;
revoke all on function public.invoice_settlement_for_branch(uuid,uuid,uuid[],boolean,integer,integer) from public,anon;
grant execute on function public.invoice_settlement_for_branch(uuid,uuid,uuid[],boolean,integer,integer) to authenticated;

commit;
