-- Return documents imported from Manager live only in public.documents; the
-- returns tables were never populated for them, so the returns register showed
-- nothing. List them next to the real return records as read-only rows, named
-- after their own document number, with the journal that carried their party
-- control line when exactly one posted journal matches amount and date.
create or replace function public.return_register_page(
  p_branch_id uuid,
  p_kind text,
  p_limit integer default 100,
  p_offset integer default 0,
  p_search text default null,
  p_from_date date default null,
  p_to_date date default null,
  p_status text default null,
  p_party_id uuid default null,
  p_currency_code text default null,
  p_warehouse_id uuid default null,
  p_min_amount numeric default null,
  p_max_amount numeric default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $function$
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

  with return_rows as not materialized (
    select r.id,r.branch_id,r.return_number,r.sales_invoice_document_id as invoice_document_id,
      r.party_id,r.warehouse_id,r.return_date,r.currency_code,r.exchange_rate,r.total_amount,
      r.status,r.reason,r.notes,r.journal_id,'sales'::text as kind,false as imported
    from public.sales_returns r
    where p_kind='sales' and r.branch_id=p_branch_id
    union all
    select r.id,r.branch_id,r.return_number,r.purchase_invoice_document_id as invoice_document_id,
      r.party_id,r.warehouse_id,r.return_date,r.currency_code,r.exchange_rate,r.total_amount,
      r.status,r.reason,r.notes,r.journal_id,'purchase'::text as kind,false as imported
    from public.purchase_returns r
    where p_kind='purchase' and r.branch_id=p_branch_id
  ),
  imported_rows as not materialized (
    select d.id,d.branch_id,d.document_number as return_number,
      null::uuid as invoice_document_id,
      d.party_id,
      null::uuid as warehouse_id,
      d.document_date as return_date,
      d.currency_code,
      coalesce(nullif(d.exchange_rate,0),1) as exchange_rate,
      amount.total_amount,
      d.status,
      null::text as reason,
      d.notes,
      matched.journal_id,
      p_kind::text as kind,
      true as imported
    from public.documents d
    cross join lateral (
      select greatest(coalesce((select sum(dl.line_total) from public.document_lines dl where dl.document_id=d.id),0)
        - coalesce(d.header_discount_amount,0),0)::numeric as total_amount
    ) amount
    left join lateral (
      select (array_agg(x.id))[1] as journal_id
      from public.journals x
      where x.status='posted' and x.organization_id=d.organization_id
        and amount.total_amount>0
        and abs(x.journal_date-d.document_date)<=3
        and (select sum(l.debit-l.credit) from public.journal_lines l
              where l.journal_id=x.id and l.party_id=d.party_id
                and l.account_code=case when p_kind='sales' then '1200' else '2100' end)
            = (case when p_kind='sales' then -1 else 1 end)*amount.total_amount
        and not exists (select 1 from public.sales_invoices si where si.journal_id=x.id)
        and not exists (select 1 from public.purchase_invoices pi where pi.journal_id=x.id)
        and not exists (select 1 from public.cash_documents cd where cd.journal_id=x.id)
        and not exists (select 1 from public.sales_returns sr where sr.journal_id=x.id)
        and not exists (select 1 from public.purchase_returns pr where pr.journal_id=x.id)
      having count(*)=1
    ) matched on true
    where d.branch_id=p_branch_id
      and d.organization_id is not null
      and d.document_type=case when p_kind='sales' then 'sales_return' else 'purchase_return' end
      and d.status in ('posted','draft','cancelled')
      and not exists (
        select 1 from public.sales_returns sr
        where sr.branch_id=d.branch_id and sr.return_number=d.document_number)
      and not exists (
        select 1 from public.purchase_returns pr
        where pr.branch_id=d.branch_id and pr.return_number=d.document_number)
  ),
  all_returns as not materialized (
    select * from return_rows
    union all
    select * from imported_rows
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
      'imported',r.imported,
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

revoke all on function public.return_register_page(uuid,text,integer,integer,text,date,date,text,uuid,text,uuid,numeric,numeric) from public;
revoke all on function public.return_register_page(uuid,text,integer,integer,text,date,date,text,uuid,text,uuid,numeric,numeric) from anon;
grant execute on function public.return_register_page(uuid,text,integer,integer,text,date,date,text,uuid,text,uuid,numeric,numeric) to authenticated;
