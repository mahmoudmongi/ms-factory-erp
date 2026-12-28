-- Voucher register: same page/visibility rules as 20261222010000, but
--  * same-day vouchers follow their number instead of a random uuid, so the
--    register reads in the order the vouchers were issued;
--  * the search box also matches the amount and the document date.
create or replace function public.cash_voucher_register_page(
  p_branch_id uuid,
  p_document_types text[] default null,
  p_search text default null,
  p_from date default null,
  p_to date default null,
  p_sort_column text default 'document_date',
  p_sort_direction text default 'desc',
  p_limit integer default 50,
  p_offset integer default 0
)
returns table(
  id uuid,
  organization_id uuid,
  branch_id uuid,
  document_type text,
  document_number text,
  document_date date,
  party_id uuid,
  party_code text,
  party_name_ar text,
  party_name_en text,
  payment_method text,
  cash_box_id uuid,
  bank_account_id uuid,
  wallet_account_id uuid,
  currency_code text,
  exchange_rate numeric,
  amount numeric,
  reference_number text,
  notes text,
  status text,
  journal_id uuid,
  posted_at timestamptz,
  production_order_id uuid,
  subcontract_job_id uuid,
  production_order_number text,
  subcontract_job_number text,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_sort text;
  v_dir text;
  v_limit integer := greatest(1, least(coalesce(p_limit, 50), 200));
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['treasury.view','treasury.manage','reports.view'], p_branch_id) then
    raise exception 'Treasury permission required' using errcode = '42501';
  end if;
  if p_document_types is not null and exists (
    select 1 from unnest(p_document_types) t
    where t not in ('receipt','payment','customer_refund','supplier_refund')
  ) then
    raise exception 'Invalid cash document type' using errcode = '22023';
  end if;
  v_sort := case
    when p_sort_column in ('document_number','document_date','document_type','party_name_ar','party_name_en','payment_method','amount','status','journal_id','notes') then p_sort_column
    else 'document_date'
  end;
  v_dir := case when lower(coalesce(p_sort_direction, 'desc')) = 'asc' then 'asc' else 'desc' end;

  return query execute format($sql$
    select
      cd.id,
      cd.organization_id,
      cd.branch_id,
      cd.document_type::text as document_type,
      cd.document_number::text as document_number,
      cd.document_date,
      cd.party_id,
      p.party_code,
      p.name_ar as party_name_ar,
      p.name_en as party_name_en,
      cd.payment_method::text as payment_method,
      cd.cash_box_id,
      cd.bank_account_id,
      cd.wallet_account_id,
      cd.currency_code::text as currency_code,
      cd.exchange_rate::numeric as exchange_rate,
      cd.amount::numeric as amount,
      cd.reference_number,
      cd.notes,
      cd.status::text as status,
      cd.journal_id,
      cd.posted_at,
      cd.production_order_id,
      cd.subcontract_job_id,
      po.order_number::text as production_order_number,
      sj.job_number::text as subcontract_job_number,
      count(*) over() as total_count
    from public.cash_documents cd
    left join public.parties p on p.id = cd.party_id
    left join public.production_orders po on po.id = cd.production_order_id
    left join public.subcontract_jobs sj on sj.id = cd.subcontract_job_id
    where cd.branch_id = $1
      and ($2::text[] is null or cd.document_type::text = any($2))
      and (
        $3::text is null
        or trim($3) = ''
        or concat_ws(' ', cd.document_number, cd.reference_number, cd.notes, cd.currency_code, p.party_code, p.name_ar, p.name_en, po.order_number, sj.job_number,
                 cd.amount::text, to_char(cd.document_date, 'YYYY-MM-DD')) ilike '%%' || $3 || '%%'
      )
      and ($4::date is null or cd.document_date >= $4)
      and ($5::date is null or cd.document_date <= $5)
    order by %I %s nulls last, cd.document_date desc, cd.document_number desc, cd.id asc
    limit $6 offset $7
  $sql$, v_sort, v_dir)
  using p_branch_id, p_document_types, p_search, p_from, p_to, v_limit, v_offset;
end;
$function$;

revoke all on function public.cash_voucher_register_page(uuid,text[],text,date,date,text,text,integer,integer) from public, anon;
grant execute on function public.cash_voucher_register_page(uuid,text[],text,date,date,text,text,integer,integer) to authenticated;

comment on function public.cash_voucher_register_page(uuid,text[],text,date,date,text,text,integer,integer) is
'Page-scoped receipts/payments register with one permission check, server search/date filters, safe sort whitelist, and total_count for pagination.';
