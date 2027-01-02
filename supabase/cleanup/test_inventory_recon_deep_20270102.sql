-- Read-only deep inventory vs GL reconciliation for Test (no writes).
select set_config('request.jwt.claim.sub', coalesce((select ur.user_id::text from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code in ('admin','super_admin') order by (r.code='super_admin') desc limit 1), (select id::text from public.profiles limit 1)), false);
select set_config('request.jwt.claim.role', 'authenticated', false);
with b as (
  select id, organization_id from public.branches order by created_at nulls last limit 1
), val_wh as (
  select v.warehouse_name_ar wh, v.warehouse_type, sum(v.inventory_value) value, sum(v.quantity_on_hand) qty
  from public.inventory_valuation v cross join b where v.branch_id=b.id
  group by v.warehouse_name_ar, v.warehouse_type
), val_kind as (
  select p.product_kind, sum(v.inventory_value) value, sum(v.quantity_on_hand) qty
  from public.inventory_valuation v
  join public.products p on p.id=v.product_id
  cross join b where v.branch_id=b.id
  group by p.product_kind
), gl as (
  select jl.account_code, sum(jl.debit-jl.credit) bal
  from public.journals j join public.journal_lines jl on jl.journal_id=j.id cross join b
  where j.branch_id=b.id and j.status='posted' group by jl.account_code
), accounts as (
  select a.account_code, a.name_ar,
    coalesce(gl.bal,0) bal
  from public.chart_of_accounts a cross join b
  left join gl on gl.account_code=a.account_code
  where a.organization_id=b.organization_id
    and a.account_code in ('1300','1320','1330','1390','1310','7300','7350')
)
select 'warehouses' k, jsonb_agg(jsonb_build_object('wh',wh,'type',warehouse_type,'value',value,'qty',qty) order by wh)::text v from val_wh
union all
select 'by_kind', jsonb_agg(jsonb_build_object('kind',product_kind,'value',value,'qty',qty) order by product_kind)::text from val_kind
union all
select 'accounts', jsonb_agg(jsonb_build_object('code',account_code,'name',name_ar,'bal',bal) order by account_code)::text from accounts
union all
select 'gl_inv_total', jsonb_build_object('sum',(select coalesce(sum(bal),0) from accounts where account_code in ('1300','1320','1330','1390')))::text
union all
select 'val_total', jsonb_build_object('sum',(select coalesce(sum(value),0) from val_wh),'qty',(select coalesce(sum(qty),0) from val_wh))::text;
