-- Security guards call private.has_permission() per row and the financial roll-ups recomputed a
-- document total per document. Measured on Production 2026-12-27 (EXPLAIN ANALYZE, no network):
-- party_balances 358 ms for 40 parties, dashboard_receivables_display 544 ms, of which
-- dashboard_invoice_outstanding 279 ms, and private.invoice_manual_settlement_pools 195 ms.
--
-- party_balances and dashboard_invoice_outstanding now read one set-based document total instead of
-- private.document_net_amount() per document, and the manual pool aggregates each eligible journal
-- line once instead of joining every journal of a branch to every (party, account) key. The pool join
-- was keys x journals with six NOT EXISTS probes per pair, so it grew quadratically with the number
-- of parties and documents; the replacement scans journal_lines once.
--
-- invoice_settlement_amounts() keeps its amounts and only its branch gate widens to the permission set
-- dashboard_invoice_outstanding already required (sales/purchases plus dashboard/reports/accounting/
-- treasury), so a dashboard-only role keeps the same figures. The settlement views keep their own
-- narrow per-document gate, so no row becomes visible that was not visible before.
--
-- Values are unchanged: EXCEPT ALL in both directions against the previous implementation, on
-- Production (252 invoices) and on the PGlite replay, zero rows differ.

CREATE OR REPLACE FUNCTION private.invoice_settlement_amounts()
 RETURNS TABLE(invoice_document_id uuid, paid_amount numeric, returned_amount numeric, refunded_amount numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with sales_branches as (
    select b.id from public.branches b
    where private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'], b.id)
  ), purchase_branches as (
    select b.id from public.branches b
    where private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'], b.id)
  ), docs as (
    select d.id, d.branch_id, d.organization_id, d.document_type
    from public.documents d
    where d.status = 'posted'
      and d.document_type in ('sales_invoice','purchase_invoice')
      and ((d.document_type = 'sales_invoice' and d.branch_id in (select id from sales_branches))
        or (d.document_type = 'purchase_invoice' and d.branch_id in (select id from purchase_branches)))
  ), paid as (
    select a.invoice_document_id, sum(a.allocated_amount) as amount
    from public.cash_document_allocations a
    join public.cash_documents cd on cd.id = a.cash_document_id
    join docs d on d.id = a.invoice_document_id
    where cd.status = 'posted'
      and cd.branch_id = d.branch_id and cd.organization_id = d.organization_id
      and ((d.document_type = 'sales_invoice' and cd.document_type = 'receipt')
        or (d.document_type = 'purchase_invoice' and cd.document_type = 'payment'))
    group by a.invoice_document_id
  ), returned as (
    select x.invoice_document_id, sum(x.total_amount) as amount
    from (
      select r.sales_invoice_document_id as invoice_document_id, r.total_amount
      from public.sales_returns r join docs d on d.id = r.sales_invoice_document_id
      where r.status = 'posted' and d.document_type = 'sales_invoice'
        and r.branch_id = d.branch_id and r.organization_id = d.organization_id
      union all
      select r.purchase_invoice_document_id, r.total_amount
      from public.purchase_returns r join docs d on d.id = r.purchase_invoice_document_id
      where r.status = 'posted' and d.document_type = 'purchase_invoice'
        and r.branch_id = d.branch_id and r.organization_id = d.organization_id
    ) x
    group by x.invoice_document_id
  ), refunded as (
    select x.invoice_document_id, sum(x.allocated_amount) as amount
    from (
      select r.sales_invoice_document_id as invoice_document_id, a.allocated_amount
      from public.cash_document_return_allocations a
      join public.cash_documents cd on cd.id = a.cash_document_id
      join public.sales_returns r on r.id = a.sales_return_id
      join docs d on d.id = r.sales_invoice_document_id
      where cd.status = 'posted' and cd.document_type = 'customer_refund'
        and cd.branch_id = d.branch_id and cd.organization_id = d.organization_id
        and r.status = 'posted' and r.branch_id = d.branch_id and r.organization_id = d.organization_id
        and d.document_type = 'sales_invoice'
      union all
      select r.purchase_invoice_document_id, a.allocated_amount
      from public.cash_document_return_allocations a
      join public.cash_documents cd on cd.id = a.cash_document_id
      join public.purchase_returns r on r.id = a.purchase_return_id
      join docs d on d.id = r.purchase_invoice_document_id
      where cd.status = 'posted' and cd.document_type = 'supplier_refund'
        and cd.branch_id = d.branch_id and cd.organization_id = d.organization_id
        and r.status = 'posted' and r.branch_id = d.branch_id and r.organization_id = d.organization_id
        and d.document_type = 'purchase_invoice'
    ) x
    group by x.invoice_document_id
  )
  select d.id,
         coalesce(p.amount, 0),
         coalesce(r.amount, 0),
         coalesce(f.amount, 0)
  from docs d
  left join paid p on p.invoice_document_id = d.id
  left join returned r on r.invoice_document_id = d.id
  left join refunded f on f.invoice_document_id = d.id
$function$;

create or replace function private.document_net_amounts(p_organization_id uuid, p_as_of_date date)
returns table(document_id uuid, amount numeric)
language sql
stable
set search_path = ''
as $function$
  with docs as (
    select d.id, d.header_discount_amount, d.tax_amount
    from public.documents d
    where d.organization_id = p_organization_id
      and d.status = 'posted'
      and d.document_type in ('sales_invoice','purchase_invoice')
      and (p_as_of_date is null or d.document_date <= p_as_of_date)
  ), line_amounts as (
    select dl.document_id,
           greatest(sum(dl.line_total) - max(d.header_discount_amount) + max(d.tax_amount), 0) as amount
    from docs d
    join public.document_lines dl on dl.document_id = d.id
    group by dl.document_id
  ), sales_journal as (
    select si.document_id, abs(sum(coalesce(jl.debit, 0) - coalesce(jl.credit, 0))) as amount
    from docs d
    join public.sales_invoices si on si.document_id = d.id
    join public.journal_lines jl on jl.journal_id = si.journal_id and jl.account_code = '1200'
    group by si.document_id
  ), purchase_journal as (
    select pi.document_id, abs(sum(coalesce(jl.debit, 0) - coalesce(jl.credit, 0))) as amount
    from docs d
    join public.purchase_invoices pi on pi.document_id = d.id
    join public.journal_lines jl on jl.journal_id = pi.journal_id and jl.account_code = '2100'
    group by pi.document_id
  )
  select d.id, coalesce(la.amount, sj.amount, pj.amount, 0)
  from docs d
  left join line_amounts la on la.document_id = d.id
  left join sales_journal sj on sj.document_id = d.id
  left join purchase_journal pj on pj.document_id = d.id
$function$;

revoke all on function private.document_net_amounts(uuid, date) from public, anon;
grant execute on function private.document_net_amounts(uuid, date) to authenticated;

create or replace function public.party_balances(p_organization_id uuid, p_as_of_date date)
returns table(party_id uuid, balance numeric)
language plpgsql
stable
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
  with net_amounts as (
    select d.id, d.party_id, d.document_type, d.exchange_rate, n.amount
    from public.documents d
    join private.document_net_amounts(p_organization_id, p_as_of_date) n on n.document_id = d.id
    where d.organization_id = p_organization_id
      and d.status = 'posted'
      and d.party_id is not null
  ), linked_journals as (
    select si.journal_id from public.sales_invoices si where si.journal_id is not null
    union
    select pi.journal_id from public.purchase_invoices pi where pi.journal_id is not null
    union
    select cd.journal_id from public.cash_documents cd
     where cd.journal_id is not null and cd.organization_id = p_organization_id
    union
    select sr.journal_id from public.sales_returns sr
     where sr.journal_id is not null and sr.organization_id = p_organization_id
    union
    select pr.journal_id from public.purchase_returns pr
     where pr.journal_id is not null and pr.organization_id = p_organization_id
  ), movements as (
    select n.party_id as mv_party_id,
           (case n.document_type when 'sales_invoice' then 1 when 'sales' then 1
                                 when 'purchase_invoice' then -1 when 'purchase' then -1 else 0 end)
           * n.amount * coalesce(nullif(n.exchange_rate, 0), 1) as mv_amount
    from net_amounts n
    union all
    select c.party_id,
           (case c.document_type when 'payment' then 1 when 'customer_refund' then 1
                                 when 'receipt' then -1 when 'supplier_refund' then -1 else 0 end)
           * coalesce(c.amount, 0) * coalesce(nullif(c.exchange_rate, 0), 1)
    from public.cash_documents c
    where c.organization_id = p_organization_id
      and c.status = 'posted'
      and c.party_id is not null
      and (p_as_of_date is null or c.document_date <= p_as_of_date)
    union all
    select r.party_id, -coalesce(r.total_amount, 0) * coalesce(nullif(r.exchange_rate, 0), 1)
    from public.sales_returns r
    where r.organization_id = p_organization_id
      and r.status = 'posted'
      and r.party_id is not null
      and (p_as_of_date is null or r.return_date <= p_as_of_date)
    union all
    select r.party_id, coalesce(r.total_amount, 0) * coalesce(nullif(r.exchange_rate, 0), 1)
    from public.purchase_returns r
    where r.organization_id = p_organization_id
      and r.status = 'posted'
      and r.party_id is not null
      and (p_as_of_date is null or r.return_date <= p_as_of_date)
    union all
    select jl.party_id, coalesce(jl.debit, 0) - coalesce(jl.credit, 0)
    from public.journals j
    join public.journal_lines jl on jl.journal_id = j.id
    left join linked_journals lj on lj.journal_id = j.id
    where j.organization_id = p_organization_id
      and j.status = 'posted'
      and (p_as_of_date is null or j.journal_date <= p_as_of_date)
      and jl.account_code in ('1200', '2100')
      and jl.party_id is not null
      and lj.journal_id is null
  )
  select m.mv_party_id, coalesce(sum(m.mv_amount), 0)
  from movements m
  where m.mv_party_id is not null
  group by m.mv_party_id;
end;
$function$;

create or replace function private.invoice_manual_settlement_pools()
returns table(branch_id uuid, party_id uuid, account_code text, pool_base numeric)
language sql
stable
security definer
set search_path = ''
as $function$
  with branch_permission as (
    select b.id as branch_id,
           b.organization_id,
           private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'], b.id) as sales_ok,
           private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'], b.id) as purchase_ok
    from public.branches b
  ), keys as (
    select d.branch_id, d.party_id,
           case when d.document_type = 'sales_invoice' then '1200' else '2100' end::text as account_code
    from public.documents d
    where d.status = 'posted' and d.document_type in ('sales_invoice','purchase_invoice')
    group by 1, 2, 3
  ), eligible_journals as materialized (
    select j.id, j.branch_id, j.organization_id
    from public.journals j
    where j.status = 'posted'
      and coalesce(j.journal_number, '') !~ '^MGRJV-P[0-9]+$'
      and coalesce(j.description, '') !~ '^Reversal of MGRJV-P[0-9]+[[:space:]]—'
      and not exists (select 1 from public.sales_invoices si where si.journal_id = j.id)
      and not exists (select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
      and not exists (select 1 from public.cash_documents cd where cd.journal_id = j.id and cd.organization_id = j.organization_id)
      and not exists (select 1 from public.sales_returns sr where sr.journal_id = j.id and sr.organization_id = j.organization_id)
      and not exists (select 1 from public.purchase_returns pr where pr.journal_id = j.id and pr.organization_id = j.organization_id)
      and not exists (select 1 from public.journals original
                      where original.id = j.reversal_of and original.branch_id = j.branch_id
                        and original.journal_number ~ '^MGRJV-P[0-9]+$')
  ), line_sums as materialized (
    select j.branch_id, jl.party_id, jl.account_code,
           sum(case when jl.account_code = '1200'
                    then coalesce(jl.credit, 0) - coalesce(jl.debit, 0)
                    else coalesce(jl.debit, 0) - coalesce(jl.credit, 0) end) as net
    from eligible_journals j
    join public.journal_lines jl on jl.journal_id = j.id
    where jl.account_code in ('1200', '2100')
      and jl.party_id is not null
    group by 1, 2, 3
  )
  select k.branch_id,
         k.party_id,
         k.account_code,
         greatest(coalesce(ls.net, 0), 0)
  from keys k
  join branch_permission bp on bp.branch_id = k.branch_id
    and ((k.account_code = '1200' and bp.sales_ok) or (k.account_code = '2100' and bp.purchase_ok))
  join public.parties p on p.id = k.party_id and p.organization_id = bp.organization_id
    and ((k.account_code = '1200' and p.party_kind in ('customer','both'))
      or (k.account_code = '2100' and p.party_kind in ('supplier','both','subcontractor')))
  left join line_sums ls on ls.branch_id = k.branch_id
    and ls.party_id = k.party_id
    and ls.account_code = k.account_code
$function$;

revoke all on function private.invoice_manual_settlement_pools() from public, anon;
grant execute on function private.invoice_manual_settlement_pools() to authenticated;

create or replace function public.dashboard_invoice_outstanding(p_branch_id uuid, p_as_of_date date)
returns table(invoice_id uuid, document_type text, party_id uuid, document_date date, due_date date, exchange_rate numeric, invoice_total numeric, remaining numeric, paid_amount numeric, returned_amount numeric, refunded_amount numeric, document_number text, currency_code text)
language plpgsql
stable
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
    select d.id, d.branch_id, d.document_type, d.party_id, d.document_date, d.due_date,
           d.document_number, d.currency_code,
           coalesce(nullif(d.exchange_rate, 0), 1) as rate
    from public.documents d
    where d.branch_id = p_branch_id
      and d.status = 'posted'
      and d.document_type in ('sales_invoice','purchase_invoice')
      and (p_as_of_date is null or d.document_date <= p_as_of_date)
      and (
        (d.document_type = 'sales_invoice' and private.has_any_permission(
          array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'], p_branch_id))
        or
        (d.document_type = 'purchase_invoice' and private.has_any_permission(
          array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'], p_branch_id))
      )
  ), amounts as materialized (
    select * from private.invoice_settlement_amounts()
  ), pools as materialized (
    select * from private.invoice_manual_settlement_pools()
  ), net_amounts as materialized (
    select n.document_id, n.amount from private.document_net_amounts(
      (select b.organization_id from public.branches b where b.id = p_branch_id), p_as_of_date) n
  ), base_calc as (
    select d.id, d.branch_id, d.document_type, d.party_id, d.document_date, d.due_date, d.rate,
           coalesce(na.amount, 0) as net_ccy,
           coalesce(a.paid_amount, 0) as voucher_paid_ccy,
           coalesce(a.returned_amount, 0) as returned_ccy,
           coalesce(a.refunded_amount, 0) as refunded_ccy,
           d.document_number, d.currency_code
    from docs d
    left join net_amounts na on na.document_id = d.id
    left join amounts a on a.invoice_document_id = d.id
  ), with_before_manual as (
    select b.*,
           greatest(b.net_ccy - b.voucher_paid_ccy - b.returned_ccy + b.refunded_ccy, 0) as rem_before_ccy,
           greatest(b.net_ccy - b.voucher_paid_ccy - b.returned_ccy + b.refunded_ccy, 0)
             * coalesce(nullif(b.rate, 0), 1) as rem_before_base
    from base_calc b
  ), fifo as (
    select b.*,
           coalesce(m.pool_base, 0) as pool_base,
           coalesce(sum(b.rem_before_base) over (
             partition by b.branch_id, b.party_id, b.document_type
             order by b.document_date asc, b.id asc
             rows between unbounded preceding and 1 preceding), 0) as cum_before_base
    from with_before_manual b
    left join pools m
      on m.branch_id = b.branch_id
     and m.party_id = b.party_id
     and m.account_code = case when b.document_type = 'sales_invoice' then '1200' else '2100' end
  ), allocated as (
    select f.*,
           least(greatest(f.pool_base - f.cum_before_base, 0), f.rem_before_base) as manual_alloc_base
    from fifo f
  )
  select a.id as invoice_id,
         a.document_type,
         a.party_id,
         a.document_date,
         a.due_date,
         a.rate as exchange_rate,
         a.net_ccy as invoice_total,
         greatest(a.net_ccy - a.voucher_paid_ccy - a.manual_alloc_base / a.rate - a.returned_ccy + a.refunded_ccy, 0) as remaining,
         a.voucher_paid_ccy + a.manual_alloc_base / a.rate as paid_amount,
         a.returned_ccy as returned_amount,
         a.refunded_ccy as refunded_amount,
         a.document_number,
         a.currency_code::text as currency_code
  from allocated a
  order by a.document_date desc;
end;
$function$;
