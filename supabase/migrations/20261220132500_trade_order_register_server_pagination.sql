-- Server-paginated sales/purchase order register. Only the requested page's lines
-- are returned; count and line aggregates are calculated in PostgreSQL for the
-- complete filtered result set. SECURITY INVOKER preserves all source RLS rules.
create or replace function public.trade_order_register_page(
  p_branch_id uuid,
  p_document_type text,
  p_limit integer default 100,
  p_offset integer default 0,
  p_search text default null,
  p_from_date date default null,
  p_to_date date default null
) returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with filtered_documents as not materialized (
    select d.id,d.document_number,d.document_date,d.document_type,d.party_id,d.status
    from public.documents d
    left join public.parties p on p.id=d.party_id
    where d.branch_id=p_branch_id
      and d.document_type=p_document_type
      and p_document_type in ('sales_order','purchase_order')
      and (p_from_date is null or d.document_date>=p_from_date)
      and (p_to_date is null or d.document_date<=p_to_date)
      and (
        nullif(btrim(p_search),'') is null
        or d.document_number ilike '%'||btrim(p_search)||'%'
        or coalesce(p.party_code,'') ilike '%'||btrim(p_search)||'%'
        or coalesce(p.name_ar,'') ilike '%'||btrim(p_search)||'%'
        or coalesce(p.name_en,'') ilike '%'||btrim(p_search)||'%'
        or exists (
          select 1 from public.document_lines sl
          join public.products sp on sp.id=sl.product_id
          where sl.document_id=d.id
            and (
              coalesce(sp.sku,'') ilike '%'||btrim(p_search)||'%'
              or coalesce(sp.barcode,'') ilike '%'||btrim(p_search)||'%'
              or coalesce(sp.name_ar,'') ilike '%'||btrim(p_search)||'%'
              or coalesce(sp.name_en,'') ilike '%'||btrim(p_search)||'%'
              or exists (
                select 1 from public.product_variants sv
                where sv.id=sl.variant_id
                  and coalesce(sv.barcode,'') ilike '%'||btrim(p_search)||'%'
              )
            )
        )
      )
  ),
  line_totals as not materialized (
    select dl.document_id,
      coalesce(sum(dl.quantity),0) as quantity_total,
      coalesce(sum(dl.line_total),0) as amount_total
    from public.document_lines dl
    join filtered_documents fd on fd.id=dl.document_id
    group by dl.document_id
  ),
  summary as (
    select count(*)::bigint as total_count,
      count(*) filter(where fd.status='draft')::bigint as draft_count,
      coalesce(sum(lt.quantity_total),0)::numeric as quantity_total,
      coalesce(sum(lt.amount_total),0)::numeric as amount_total
    from filtered_documents fd
    left join line_totals lt on lt.document_id=fd.id
  ),
  page_documents as (
    select fd.* from filtered_documents fd
    order by fd.document_date desc,fd.id desc
    limit least(greatest(coalesce(p_limit,100),1),200)
    offset greatest(coalesce(p_offset,0),0)
  ),
  page_rows as (
    select pd.id,pd.document_number,pd.document_date,pd.document_type,pd.party_id,pd.status,
      jsonb_build_object(
        'id',p.id,'party_code',p.party_code,'name_ar',p.name_ar,'name_en',p.name_en,'party_kind',p.party_kind
      ) as party,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'id',dl.id,'document_id',dl.document_id,'product_id',dl.product_id,'variant_id',dl.variant_id,
          'quantity',dl.quantity,'unit_price',dl.unit_price,'discount_amount',dl.discount_amount,'line_total',dl.line_total,
          'product',case when pr.id is null then null else jsonb_build_object(
            'id',pr.id,'sku',pr.sku,'name_ar',pr.name_ar,'name_en',pr.name_en,
            'base_unit',pr.base_unit,'is_active',pr.is_active,'barcode',pr.barcode,
            'variants',coalesce((
              select jsonb_agg(jsonb_build_object('id',v.id,'product_id',v.product_id,'size_code',v.size_code,'color_code',v.color_code,'barcode',v.barcode) order by v.id)
              from public.product_variants v where v.product_id=pr.id
            ),'[]'::jsonb)
          ) end
        ) order by dl.id)
        from public.document_lines dl
        left join public.products pr on pr.id=dl.product_id
        where dl.document_id=pd.id
      ),'[]'::jsonb) as lines
    from page_documents pd
    left join public.parties p on p.id=pd.party_id
  )
  select jsonb_build_object(
    'rows',coalesce((select jsonb_agg(jsonb_build_object(
      'id',r.id,'document_number',r.document_number,'document_date',r.document_date,
      'document_type',r.document_type,'party_id',r.party_id,'status',r.status,
      'party',r.party,'lines',r.lines
    ) order by r.document_date desc,r.id desc) from page_rows r),'[]'::jsonb),
    'total_count',s.total_count,
    'draft_count',s.draft_count,
    'quantity_total',s.quantity_total,
    'amount_total',s.amount_total
  )
  from summary s;
$$;

revoke all on function public.trade_order_register_page(uuid,text,integer,integer,text,date,date) from public,anon;
grant execute on function public.trade_order_register_page(uuid,text,integer,integer,text,date,date) to authenticated;
