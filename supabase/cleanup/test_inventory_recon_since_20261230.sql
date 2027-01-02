-- Read-only: inventory movements vs GL stock postings after 2026-12-30 (Test, no writes).
select set_config('request.jwt.claim.sub', coalesce((select ur.user_id::text from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code in ('admin','super_admin') order by (r.code='super_admin') desc limit 1), (select id::text from public.profiles limit 1)), false);
select set_config('request.jwt.claim.role', 'authenticated', false);
with b as (
  select id, organization_id from public.branches order by created_at nulls last limit 1
), sm as (
  select sm.movement_type, count(*) n,
         sum((sm.quantity_in-sm.quantity_out)*sm.unit_cost) value
  from public.stock_movements sm cross join b
  where sm.branch_id=b.id and sm.movement_date::date > '2026-12-30'
  group by sm.movement_type
), sm_total as (
  select coalesce(sum((sm.quantity_in-sm.quantity_out)*sm.unit_cost),0) value, count(*) n
  from public.stock_movements sm cross join b
  where sm.branch_id=b.id and sm.movement_date::date > '2026-12-30'
), gl as (
  select jl.account_code, count(*) n, round(sum(jl.debit-jl.credit),2) net
  from public.journals j join public.journal_lines jl on jl.journal_id=j.id cross join b
  where j.branch_id=b.id and j.status='posted' and j.journal_date > '2026-12-30'
    and jl.account_code in ('1300','1310','1320','1330','1390','7300','7350')
  group by jl.account_code
), recent as (
  select j.journal_number, j.journal_date, jl.account_code, round(sum(jl.debit-jl.credit),2) net,
         left(coalesce(j.description,''),70) descr
  from public.journals j join public.journal_lines jl on jl.journal_id=j.id cross join b
  where j.branch_id=b.id and j.status='posted' and j.journal_date > '2026-12-30'
    and jl.account_code in ('1300','1320','1330','1390')
  group by j.journal_number, j.journal_date, jl.account_code, j.description
  having abs(sum(jl.debit-jl.credit)) > 0.001
  order by j.journal_date, j.journal_number, jl.account_code
)
select 'movement_types_since' k, jsonb_agg(jsonb_build_object('type',movement_type,'n',n,'value',round(value,2)) order by movement_type)::text v from sm
union all
select 'movements_total_since', jsonb_build_object('value',round(value,2),'n',n)::text from sm_total
union all
select 'gl_stock_since', jsonb_agg(jsonb_build_object('code',account_code,'n',n,'net',net) order by account_code)::text from gl
union all
select 'recent_journals', coalesce(jsonb_agg(jsonb_build_object('num',journal_number,'date',journal_date,'code',account_code,'net',net,'descr',descr) order by journal_date,journal_number,account_code),'[]'::jsonb)::text from recent;
