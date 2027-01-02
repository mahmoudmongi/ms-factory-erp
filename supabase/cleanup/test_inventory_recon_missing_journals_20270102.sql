-- Read-only: stock movements without a posted journal, by type (Test, no writes).
select set_config('request.jwt.claim.sub', coalesce((select ur.user_id::text from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code in ('admin','super_admin') order by (r.code='super_admin') desc limit 1), (select id::text from public.profiles limit 1)), false);
select set_config('request.jwt.claim.role', 'authenticated', false);
with b as (
  select id, organization_id from public.branches order by created_at nulls last limit 1
), sm as (
  select sm.movement_type, sm.movement_date::date d, sm.journal_id, j.status jstatus,
         round((sm.quantity_in-sm.quantity_out)*sm.unit_cost,2) value, sm.id
  from public.stock_movements sm
  left join public.journals j on j.id=sm.journal_id
  cross join b
  where sm.branch_id=b.id
), missing as (
  select * from sm where journal_id is null or jstatus is distinct from 'posted'
)
select 'journal_statuses' k, coalesce((select jsonb_agg(jsonb_build_object('status',coalesce(jstatus,'NULL'),'n',n,'val',val) order by n desc)
  from (select jstatus, count(*) n, round(sum(value),2) val from sm group by jstatus) x),'[]'::jsonb)::text v
union all
select 'missing_by_type', coalesce((select jsonb_agg(jsonb_build_object('t',movement_type,'n',n,'val',val,'min',mind,'max',maxd) order by abs(val) desc)
  from (select movement_type, count(*) n, round(sum(value),2) val, min(d) mind, max(d) maxd from missing group by movement_type) y),'[]'::jsonb)::text
union all
select 'missing_total', jsonb_build_object('n',count(*),'val',round(sum(value),2))::text from missing
union all
select 'missing_recent', coalesce(jsonb_agg(jsonb_build_object('d',d,'t',movement_type,'val',value,'jid',journal_id,'jstatus',jstatus) order by d,movement_type),'[]'::jsonb)::text
  from missing where d > '2026-12-29';
