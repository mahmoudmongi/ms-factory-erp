-- Read-only inventory vs GL reconciliation for Test (no writes).
select set_config('request.jwt.claim.sub', coalesce((select ur.user_id::text from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code in ('admin','super_admin') order by (r.code='super_admin') desc limit 1), (select id::text from public.profiles limit 1)), false);
select set_config('request.jwt.claim.role', 'authenticated', false);
with b as (
  select id, organization_id from public.branches order by created_at nulls last limit 1
), val as (
  select v.warehouse_name_ar, v.warehouse_type, sum(v.inventory_value) value, sum(v.quantity_on_hand) qty
  from public.inventory_valuation v cross join b where v.branch_id=b.id
  group by v.warehouse_name_ar, v.warehouse_type
), gl as (
  select jl.account_code, sum(jl.debit-jl.credit) bal
  from public.journals j join public.journal_lines jl on jl.journal_id=j.id cross join b
  where j.branch_id=b.id and j.status='posted' group by jl.account_code
), names as (
  select a.account_code, a.name_ar, a.name_en
  from public.chart_of_accounts a cross join b
  where a.organization_id=b.organization_id
    and (a.account_code like '13%' or a.account_code in ('1300','1320','1330','1390'))
)
select 'warehouse_value' k, jsonb_agg(jsonb_build_object('wh',warehouse_name_ar,'type',warehouse_type,'value',value,'qty',qty) order by value desc)::text v from val
union all
select 'stock_accounts', jsonb_agg(jsonb_build_object('code',account_code,'name',name_ar,'bal',bal) order by account_code)::text
from (select distinct on (n.account_code) n.account_code,n.name_ar,gl.bal from names n left join gl on gl.account_code=n.account_code order by n.account_code) x
union all
select 'movement_types', (select jsonb_agg(jsonb_build_object('type',movement_type,'qty',qty,'value',value,'n',n) order by movement_type)::text
  from (select sm.movement_type, sum(sm.quantity_in-sm.quantity_out) qty,
          sum((sm.quantity_in-sm.quantity_out)*sm.unit_cost) value, count(*) n
        from public.stock_movements sm cross join b where sm.branch_id=b.id group by sm.movement_type) t)
union all
select 'valuation_total', (select jsonb_build_object('value',sum(value),'qty',sum(qty)))::text from val
union all
select 'gl_stock_total', (select jsonb_build_object('sum',coalesce(sum(bal),0)))::text from gl where account_code in ('1300','1320','1330','1390');
