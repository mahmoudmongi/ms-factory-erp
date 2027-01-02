-- Read-only: verify deletion of ad-hoc opening_balance movement and new inventory vs GL (Test, no writes).
select set_config('request.jwt.claim.sub', coalesce((select ur.user_id::text from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code in ('admin','super_admin') order by (r.code='super_admin') desc limit 1), (select id::text from public.profiles limit 1)), false);
select set_config('request.jwt.claim.role', 'authenticated', false);
with b as (
  select id, organization_id from public.branches order by created_at nulls last limit 1
), val as (
  select round(sum(v.inventory_value),2) value, sum(v.quantity_on_hand) qty
  from public.inventory_valuation v cross join b where v.branch_id=b.id
), gl as (
  select jl.account_code, round(sum(jl.debit-jl.credit),2) bal
  from public.journals j join public.journal_lines jl on jl.journal_id=j.id cross join b
  where j.branch_id=b.id and j.status='posted' group by jl.account_code
), recent as (
  select sm.id, sm.movement_type, round((sm.quantity_in-sm.quantity_out)*sm.unit_cost,2) val, sm.journal_id
  from public.stock_movements sm cross join b
  where sm.branch_id=b.id and sm.movement_date::date > '2026-12-30'
)
select 'opening_balance_rows' k, (select count(*) from public.stock_movements where movement_type='opening_balance')::text v
union all
select 'recent_movements', coalesce((select jsonb_agg(jsonb_build_object('t',movement_type,'val',val,'jid',journal_id) order by movement_type) from recent),'[]'::jsonb)::text
union all
select 'valuation', jsonb_build_object('value',value,'qty',qty)::text from val
union all
select 'gl_stock', coalesce((select jsonb_agg(jsonb_build_object('code',account_code,'bal',bal) order by account_code) from gl where account_code in ('1300','1320','1330','1390')),'[]'::jsonb)::text
union all
select 'gl_stock_total', coalesce((select round(sum(bal),2) from gl where account_code in ('1300','1320','1330','1390')),0)::text
union all
select 'diff_valuation_vs_gl', coalesce((select round((select sum(bal) from gl where account_code in ('1300','1320','1330','1390')) - (select value from val),2)),0)::text;
