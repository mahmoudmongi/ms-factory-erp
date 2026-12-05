create or replace view public.subcontractor_custody_statement
with (security_invoker = true)
as
select
  c.id as transaction_id,
  c.organization_id,
  c.branch_id,
  c.subcontract_job_id,
  j.job_number,
  c.production_operation_id,
  op.operation_code,
  op.name_ar as operation_name_ar,
  op.name_en as operation_name_en,
  c.movement_type,
  c.transaction_date,
  c.product_id,
  p.sku,
  p.name_ar as product_name_ar,
  p.name_en as product_name_en,
  c.variant_id,
  pv.size_code,
  pv.color_code,
  c.source_party_id,
  source_party.party_code as source_party_code,
  source_party.name_ar as source_party_name_ar,
  c.destination_party_id,
  destination_party.party_code as destination_party_code,
  destination_party.name_ar as destination_party_name_ar,
  c.source_warehouse_id,
  source_warehouse.code as source_warehouse_code,
  c.destination_warehouse_id,
  destination_warehouse.code as destination_warehouse_code,
  c.quantity,
  c.accepted_quantity,
  c.rejected_quantity,
  c.unit_cost,
  c.total_cost,
  case when c.movement_type='dispatch' then c.quantity else -c.quantity end as signed_custody_quantity,
  case when c.movement_type='dispatch' then c.total_cost else -c.total_cost end as signed_custody_value,
  o.base_currency,
  c.operation_transaction_id,
  c.notes,
  c.created_at,
  c.created_by
from public.subcontract_operation_custody_transactions c
join public.subcontract_jobs j on j.id=c.subcontract_job_id
join public.production_operations op on op.id=c.production_operation_id
join public.products p on p.id=c.product_id
join public.organizations o on o.id=c.organization_id
left join public.product_variants pv on pv.id=c.variant_id
left join public.parties source_party on source_party.id=c.source_party_id
left join public.parties destination_party on destination_party.id=c.destination_party_id
left join public.warehouses source_warehouse on source_warehouse.id=c.source_warehouse_id
left join public.warehouses destination_warehouse on destination_warehouse.id=c.destination_warehouse_id
where c.movement_type in ('dispatch','receipt');

revoke all on public.subcontractor_custody_statement from anon;
grant select on public.subcontractor_custody_statement to authenticated;

comment on view public.subcontractor_custody_statement is
'Detailed branch-scoped external subcontractor custody transaction statement with source/destination parties and warehouses, accepted/rejected quantities and carrying value. Uses underlying RLS through SECURITY INVOKER.';
