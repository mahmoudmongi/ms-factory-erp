-- Read-only: final breakdown of the 411.98 raw-material GL gap (Test, no writes).
select set_config('request.jwt.claim.sub', coalesce((select ur.user_id::text from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code in ('admin','super_admin') order by (r.code='super_admin') desc limit 1), (select id::text from public.profiles limit 1)), false);
select set_config('request.jwt.claim.role', 'authenticated', false);
with b as (
  select id, organization_id from public.branches order by created_at nulls last limit 1
), val as (
  select v.warehouse_id, v.warehouse_name_ar wh, v.warehouse_type, p.product_kind kind,
         round(sum(v.inventory_value),2) value, sum(v.quantity_on_hand) qty
  from public.inventory_valuation v join public.products p on p.id=v.product_id
  cross join b where v.branch_id=b.id
  group by v.warehouse_id, v.warehouse_name_ar, v.warehouse_type, p.product_kind
), sm as (
  select sm.id, sm.movement_date, sm.movement_type, sm.journal_id,
         w.name_ar wh, w.warehouse_type, p.sku, p.product_kind kind,
         sm.quantity_in, sm.quantity_out, sm.unit_cost,
         round((sm.quantity_in-sm.quantity_out)*sm.unit_cost,2) value,
         sm.source_document_id, sm.notes
  from public.stock_movements sm
  join public.warehouses w on w.id=sm.warehouse_id
  join public.products p on p.id=sm.product_id
  cross join b
  where sm.branch_id=b.id and sm.movement_date::date > '2026-12-30'
), sm_gl as (
  select m.id,
         coalesce((select round(sum(jl.debit-jl.credit),2)
                   from public.journal_lines jl join public.journals j on j.id=jl.journal_id
                   where jl.journal_id=m.journal_id and j.status='posted'
                     and jl.account_code in ('1300','1310','1320','1330','1390')),0) gl_net
  from sm m
), nojournal as (
  select m.id, m.movement_date::date d, m.movement_type t, m.wh, m.kind, m.sku,
         round(m.quantity_in-m.quantity_out,3) qty, m.unit_cost, m.value,
         m.source_document_id, m.notes
  from sm m left join sm_gl g on g.id=m.id
  where m.journal_id is null or g.gl_net = 0
)
select 'val_by_wh_kind' k, jsonb_agg(jsonb_build_object('wh',wh,'type',warehouse_type,'kind',kind,'value',value,'qty',qty) order by kind,wh)::text v from val
union all
select 'movements_since', coalesce(jsonb_agg(jsonb_build_object('d',movement_date::date,'t',movement_type,'wh',wh,'wh_type',warehouse_type,'sku',sku,'kind',kind,'qty',round(quantity_in-quantity_out,3),'cost',unit_cost,'val',value,'jid',journal_id,'gl',(select gl_net from sm_gl g where g.id=sm.id)) order by movement_date,movement_type,sku),'[]'::jsonb)::text from sm
union all
select 'no_journal_since', coalesce(jsonb_agg(jsonb_build_object('d',d,'t',t,'wh',wh,'kind',kind,'sku',sku,'qty',qty,'cost',unit_cost,'val',val,'src',source_document_id,'notes',left(coalesce(notes,''),60)) order by d,t,sku),'[]'::jsonb)::text from nojournal
union all
select 'no_journal_since_total', jsonb_build_object('n',count(*),'val',coalesce(round(sum(val),2),0))::text from nojournal;
