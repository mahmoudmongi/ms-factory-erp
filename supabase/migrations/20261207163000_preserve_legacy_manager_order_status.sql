alter table private.manager_legacy_production_order_conversion
  add column if not exists legacy_source_status text;

update private.manager_legacy_production_order_conversion
set legacy_source_status = 'Complete'
where legacy_source_status is null;

comment on column private.manager_legacy_production_order_conversion.legacy_source_status
is 'Original Manager API2 production-order status; retained for audit only and never copied to the new subcontract job status.';