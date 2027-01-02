-- Read-only: all-time stock movements vs GL stock accounts and cost layers (Test, no writes).
select set_config('request.jwt.claim.sub', coalesce((select ur.user_id::text from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code in ('admin','super_admin') order by (r.code='super_admin') desc limit 1), (select id::text from public.profiles limit 1)), false);
select set_config('request.jwt.claim.role', 'authenticated', false);
with b as (
  select id, organization_id from public.branches order by created_at nulls last limit 1
), sm as (
  select sm.movement_type, sm.journal_id,
         round((sm.quantity_in-sm.quantity_out)*sm.unit_cost,2) value,
         j.status jstatus
  from public.stock_movements sm
  left join public.journals j on j.id=sm.journal_id
  cross join b
  where sm.branch_id=b.id
), gl as (
  select jl.account_code, round(sum(jl.debit-jl.credit),2) net
  from public.journals j join public.journal_lines jl on jl.journal_id=j.id
  cross join b
  where j.branch_id=b.id and j.status='posted' group by jl.account_code
), layers as (
  select round(sum(l.quantity_remaining*l.unit_cost),2) val, round(sum(l.quantity_remaining),4) qty
  from public.stock_cost_layers l cross join b where l.branch_id=b.id
)
select 'total_movements' k, jsonb_build_object('val',round(sum(value),2),'n',count(*))::text v from sm
union all
select 'movements_without_posted_journal', jsonb_build_object('val',coalesce(round(sum(value),2),0),'n',count(*))::text
  from sm where journal_id is null or jstatus is distinct from 'posted'
union all
select 'movements_by_type', coalesce(jsonb_agg(jsonb_build_object('t',movement_type,'n',n,'val',val) order by val desc),'[]'::jsonb)::text
  from (select movement_type, count(*) n, round(sum(value),2) val from sm group by movement_type) t
union all
select 'gl_stock', jsonb_agg(jsonb_build_object('code',account_code,'net',net) order by account_code)::text
  from gl where account_code in ('1300','1310','1320','1330','1390')
union all
select 'gl_stock_total', jsonb_build_object('sum',(select coalesce(round(sum(net),2),0) from gl where account_code in ('1300','1320','1330','1390')))::text
union all
select 'layers', jsonb_build_object('val',val,'qty',qty)::text from layers;
