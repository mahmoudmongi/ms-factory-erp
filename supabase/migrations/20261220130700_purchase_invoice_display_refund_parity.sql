-- Preserve refunds and manual settlements exactly as the branch settlement RPC computes them.
-- Additional purchase companion costs are an adjustment to the remaining payable, not a replacement
-- for the canonical settlement outstanding amount.
create or replace function public.purchase_invoice_display(
  p_branch_id uuid,p_ids uuid[],p_include_costs boolean default false
) returns table(document_id uuid,invoice_total numeric,additional_cost numeric,outstanding numeric,payment_status text,costs jsonb)
language sql stable security invoker set search_path = ''
as $$
  with docs as materialized (
    select d.id,d.document_number,d.currency_code,d.header_discount_amount,d.tax_amount,d.status
    from public.documents d where d.branch_id=p_branch_id and d.document_type='purchase_invoice' and d.id=any(p_ids)
  ), lines as (
    select d.id,coalesce(sum(l.line_total),0) as amount from docs d
    left join public.document_lines l on l.document_id=d.id group by d.id
  ), companions as materialized (
    select d.id as document_id,j.id as journal_id from docs d join public.journals j
      on j.branch_id=p_branch_id and j.status='posted' and j.journal_number='MGRJV-P'||d.document_number
    where d.status='posted' and d.document_number ~ '^[0-9]+$'
  ), linked as (
    select document_id,journal_id from companions
    union
    select c.document_id,j.id from companions c join public.journals j on j.reversal_of=c.journal_id
      where j.branch_id=p_branch_id and j.status='posted'
    union
    select d.id,j.id from docs d join companions c on c.document_id=d.id join public.journals j on
      substring(j.description from '^Reversal of MGRJV-P([0-9]+)[[:space:]]—')=d.document_number
      where j.branch_id=p_branch_id and j.status='posted' and d.document_number ~ '^[0-9]+$'
  ), grouped as materialized (
    select l.document_id,jl.account_id,jl.account_code::text as account_code,
      coalesce(jl.currency_code::text,'') as currency_code,
      coalesce(a.name_ar,jl.account_code::text,'') as label_ar,
      coalesce(a.name_en,a.name_ar,jl.account_code::text,'') as label_en,
      sum(coalesce(jl.debit,0)-coalesce(jl.credit,0)) as amount
    from linked l join public.journal_lines jl on jl.journal_id=l.journal_id
    left join public.chart_of_accounts a on a.id=jl.account_id
    where jl.account_code<>'2100'
    group by l.document_id,jl.account_id,jl.account_code,jl.currency_code,a.name_ar,a.name_en
    having abs(sum(coalesce(jl.debit,0)-coalesce(jl.credit,0)))>0.005
  ), extra as (
    select d.id,coalesce(sum(g.amount) filter(where g.account_code<>'6120'
      and (g.currency_code='' or g.currency_code=d.currency_code or d.currency_code is null)),0) as amount,
      case when p_include_costs then coalesce(jsonb_agg(jsonb_build_object(
        'account_code',g.account_code,'label_ar',g.label_ar,'label_en',g.label_en,
        'currency_code',g.currency_code,'amount',g.amount) order by g.amount desc)
        filter(where g.document_id is not null and (g.currency_code='' or g.currency_code=d.currency_code)),'[]'::jsonb)
      else '[]'::jsonb end as costs
    from docs d left join grouped g on g.document_id=d.id group by d.id,d.currency_code
  ), settlements as materialized (
    select * from public.invoice_settlement_for_branch(p_branch_id,p_invoice_ids=>p_ids,p_open_only=>false,p_limit=>null,p_offset=>0)
  ), totals as (
    select d.id,greatest(0,l.amount-coalesce(d.header_discount_amount,0)+coalesce(d.tax_amount,0)+e.amount) as total,
      greatest(0,l.amount-coalesce(d.header_discount_amount,0)+coalesce(d.tax_amount,0)) as base_total,
      e.amount as extra,e.costs
    from docs d join lines l on l.id=d.id join extra e on e.id=d.id
  )
  select t.id,t.total,t.extra,
    greatest(0,coalesce(s.outstanding_amount,t.base_total)+t.extra),
    case when s.invoice_document_id is null then null
      when greatest(0,coalesce(s.outstanding_amount,t.base_total)+t.extra)<=0.005 then 'settled'
      when coalesce(s.paid_amount,0)>0 or coalesce(s.returned_amount,0)>0 then 'partial' else 'unpaid' end,
    t.costs
  from totals t left join settlements s on s.invoice_document_id=t.id;
$$;
