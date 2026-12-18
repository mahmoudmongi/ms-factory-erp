-- Server-side aggregation (C3): replace full-table fetches + client-side
-- aggregation on the treasury account statement, dashboard invoice drilldown
-- and movement timeline with branch/date-scoped RPCs. All functions are
-- security invoker, pinned search_path, authenticated only, and replicate the
-- previous browser math exactly (currency conversion on the statement lines,
-- invoice total = max(0, lines sum - header discount [+ posted returns])).
-- Parity is asserted in tests/db/server-aggregation-c3.test.mjs.

-- ---------------------------------------------------------------------------
-- 1) Treasury account statement: one account's posted journal lines inside an
--    optional period, already converted to the account currency by the line
--    exchange rate (base-currency debit/credit / exchange_rate, zero when the
--    rate is not positive, mirroring the old toCurrency helper), with the
--    journal header fields the statement renders. Permission mirrors
--    account_balance_as_of (treasury.view|treasury.manage).
create or replace function public.treasury_account_statement(
  p_branch_id uuid,
  p_account_id uuid,
  p_from date default null,
  p_to date default null
)
returns table(
  id uuid,
  journal_id uuid,
  account_id uuid,
  account_code text,
  description text,
  debit numeric,
  credit numeric,
  currency_code text,
  exchange_rate numeric,
  party_id uuid,
  journal_number text,
  journal_date date,
  journal_description text,
  journal_status text,
  is_manual_entry boolean,
  is_closing_entry boolean,
  reversal_of uuid
)
language plpgsql stable security invoker set search_path = ''
as $function$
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

revoke all on function public.treasury_account_statement(uuid, uuid, date, date) from public, anon;
grant execute on function public.treasury_account_statement(uuid, uuid, date, date) to authenticated;

comment on function public.treasury_account_statement(uuid, uuid, date, date) is
'Treasury account statement rows inside an optional period with journal header fields and line amounts converted by exchange_rate, replacing the client journal_lines + journals embedded fetch.';

-- ---------------------------------------------------------------------------
-- 2) Dashboard invoice drilldown: posted sales/purchase invoices filtered by
--    optional document type/currency/period, with both raw invoice total
--    max(0, lines sum - header discount) and posted-returns total aggregated
--    in SQL instead of fetching every document + document line + return row.
create or replace function public.dashboard_invoice_list(
  p_branch_id uuid,
  p_document_type text default null,
  p_currency_code text default null,
  p_from date default null,
  p_to date default null
)
returns table(
  id uuid,
  document_number text,
  document_type text,
  document_date date,
  party_id uuid,
  party_name_ar text,
  party_name_en text,
  currency_code text,
  total numeric,
  returned_total numeric
)
language plpgsql stable security invoker set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if p_document_type is not null and p_document_type not in ('sales_invoice', 'purchase_invoice') then
    raise exception 'A valid invoice type is required' using errcode = '22023';
  end if;
  if p_from is not null and p_to is not null and p_to < p_from then
    raise exception 'Invalid date range' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['reports.view', 'accounting.view', 'dashboard.view', 'sales.view', 'purchases.view'], p_branch_id) then
    raise exception 'Dashboard permission required' using errcode = '42501';
  end if;
  return query
  select
    d.id,
    d.document_number::text,
    d.document_type::text,
    d.document_date,
    d.party_id,
    pa.name_ar,
    pa.name_en,
    d.currency_code::text,
    greatest(
      coalesce((select sum(dl.line_total) from public.document_lines dl where dl.document_id = d.id), 0)
      - coalesce(d.header_discount_amount, 0),
      0
    )::numeric as total,
    coalesce(
      case
        when d.document_type = 'sales_invoice' then
          (select sum(sr.total_amount) from public.sales_returns sr where sr.sales_invoice_document_id = d.id and sr.status = 'posted')
        else
          (select sum(pr.total_amount) from public.purchase_returns pr where pr.purchase_invoice_document_id = d.id and pr.status = 'posted')
      end,
      0
    )::numeric as returned_total
  from public.documents d
  left join public.parties pa on pa.id = d.party_id
  where d.branch_id = p_branch_id
    and d.document_type in ('sales_invoice', 'purchase_invoice')
    and (p_document_type is null or d.document_type = p_document_type)
    and (p_currency_code is null or d.currency_code = p_currency_code)
    and d.status = 'posted'
    and (p_from is null or d.document_date >= p_from)
    and (p_to is null or d.document_date <= p_to)
  order by d.document_date desc, d.id asc;
end;
$function$;

revoke all on function public.dashboard_invoice_list(uuid, text, text, date, date) from public, anon;
grant execute on function public.dashboard_invoice_list(uuid, text, text, date, date) to authenticated;

comment on function public.dashboard_invoice_list(uuid, text, text, date, date) is
'Posted invoice rows for the dashboard drilldowns with server-aggregated raw total (lines sum - header discount clamped at 0) and posted returns total.';

-- ---------------------------------------------------------------------------
-- 3) Movement timeline: sales/purchase invoices, cash vouchers and cash
--    transfers merged in one branch/date-scoped result with server-computed
--    invoice totals and party names, replacing three full-table fetches plus
--    every document line download.
create or replace function public.report_movement_timeline(
  p_branch_id uuid,
  p_from date default null,
  p_to date default null
)
returns table(
  kind text,
  sub_type text,
  id uuid,
  number text,
  movement_date date,
  status text,
  party_id uuid,
  party_name_ar text,
  party_name_en text,
  amount numeric,
  currency text
)
language plpgsql stable security invoker set search_path = ''
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if p_from is not null and p_to is not null and p_to < p_from then
    raise exception 'Invalid date range' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['reports.view', 'accounting.view', 'dashboard.view', 'sales.view', 'purchases.view', 'treasury.view', 'treasury.manage'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  select
    x.kind,
    x.sub_type,
    x.id,
    x.number,
    x.movement_date,
    x.status,
    x.party_id,
    x.party_name_ar,
    x.party_name_en,
    x.amount,
    x.currency
  from (
    select
      d.document_type::text as kind,
      null::text as sub_type,
      d.id,
      d.document_number::text as number,
      d.document_date as movement_date,
      d.status::text as status,
      d.party_id,
      pa.name_ar as party_name_ar,
      pa.name_en as party_name_en,
      greatest(
        coalesce((select sum(dl.line_total) from public.document_lines dl where dl.document_id = d.id), 0)
        - coalesce(d.header_discount_amount, 0),
        0
      )::numeric as amount,
      d.currency_code::text as currency
    from public.documents d
    left join public.parties pa on pa.id = d.party_id
    where d.branch_id = p_branch_id
      and d.document_type in ('sales_invoice', 'purchase_invoice')
      and (p_from is null or d.document_date >= p_from)
      and (p_to is null or d.document_date <= p_to)
    union all
    select
      'cash_document'::text,
      cd.document_type::text,
      cd.id,
      cd.document_number::text,
      cd.document_date,
      cd.status::text,
      cd.party_id,
      pa.name_ar,
      pa.name_en,
      cd.amount::numeric,
      cd.currency_code::text
    from public.cash_documents cd
    left join public.parties pa on pa.id = cd.party_id
    where cd.branch_id = p_branch_id
      and (p_from is null or cd.document_date >= p_from)
      and (p_to is null or cd.document_date <= p_to)
    union all
    select
      'cash_transfer'::text,
      null::text,
      t.id,
      t.transfer_number::text,
      t.transfer_date,
      t.status::text,
      null::uuid,
      null::text,
      null::text,
      t.amount::numeric,
      t.currency_code::text
    from public.cash_transfers t
    where t.branch_id = p_branch_id
      and (p_from is null or t.transfer_date >= p_from)
      and (p_to is null or t.transfer_date <= p_to)
  ) x
  order by x.movement_date desc, x.number desc, x.id desc;
end;
$function$;

revoke all on function public.report_movement_timeline(uuid, date, date) from public, anon;
grant execute on function public.report_movement_timeline(uuid, date, date) to authenticated;

comment on function public.report_movement_timeline(uuid, date, date) is
'Unified movement timeline rows (invoices, cash vouchers, transfers) newest first with server-computed invoice totals and party names.';
