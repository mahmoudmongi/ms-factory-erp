-- Read-only: raw-material valuation by warehouse and recently created stock journals (Test, no writes).
select set_config('request.jwt.claim.sub', coalesce((select ur.user_id::text from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code in ('admin','super_admin') order by (r.code='super_admin') desc limit 1), (select id::text from public.profiles limit 1)), false);
select set_config('request.jwt.claim.role', 'authenticated', false);
with b as (
  select id, organization_id from public.branches order by created_at nulls last limit 1
), val as (
  select v.warehouse_name_ar wh, p.product_kind kind, round(sum(v.inventory_value),2) value, sum(v.quantity_on_hand) qty
  from public.inventory_valuation v join public.products p on p.id=v.product_id
  cross join b where v.branch_id=b.id
  group by v.warehouse_name_ar, p.product_kind
), j as (
  select j.journal_number, j.journal_date, j.posted_at::date created, jl.account_code, round(sum(jl.debit-jl.credit),2) net, left(coalesce(j.description,''),70) descr
  from public.journals j join public.journal_lines jl on jl.journal_id=j.id cross join b
  where j.branch_id=b.id and j.status='posted'
    and jl.account_code in ('1300','1310','1320','1330','1390')
    and j.posted_at::date > '2026-12-30'
  group by j.journal_number, j.journal_date, j.posted_at::date, jl.account_code, j.description
  having abs(sum(jl.debit-jl.credit)) > 0.001
  order by j.posted_at::date, j.journal_number, jl.account_code
)
select 'val_by_wh_kind' k, jsonb_agg(jsonb_build_object('wh',wh,'kind',kind,'value',value,'qty',qty) order by kind,wh)::text v from val
union all
select 'journals_created_after', coalesce(jsonb_agg(jsonb_build_object('num',journal_number,'date',journal_date,'created',created,'code',account_code,'net',net,'descr',descr) order by created,journal_number,account_code),'[]'::jsonb)::text from j;
