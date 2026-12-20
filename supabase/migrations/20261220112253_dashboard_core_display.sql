-- Consolidate the dashboard's initial counts and recent document headers.
create or replace function public.dashboard_core_display(p_branch_id uuid)
returns table(stats jsonb,recent jsonb)
language sql stable security invoker set search_path = ''
as $$
  with docs as materialized (
    select d.id,d.document_number,d.document_type,d.document_date,d.status,d.party_id,
      d.currency_code,d.header_discount_amount,d.exchange_rate
    from public.documents d where d.branch_id=p_branch_id
  ), counts as (
    select count(*) as total,count(*) filter(where document_type='sales_invoice' and status='posted') as sales,
      count(*) filter(where document_type='purchase_invoice' and status='posted') as purchases from docs
  ), latest as (
    select * from docs order by document_date desc,id desc limit 8
  )
  select jsonb_build_object('products',(select count(*) from public.products),
    'warehouses',(select count(*) from public.warehouses w where w.branch_id=p_branch_id),
    'parties',(select count(*) from public.parties),'documents',c.total,'salesInvoices',c.sales,'purchaseInvoices',c.purchases),
    coalesce((select jsonb_agg(to_jsonb(d) order by d.document_date desc,d.id desc) from latest d),'[]'::jsonb)
  from counts c;
$$;
