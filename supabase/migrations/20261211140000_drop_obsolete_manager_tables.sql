-- Obsolete one-time Manager import leftovers with no dependents:
-- no function, view, trigger, or frontend code references them.
-- The active Manager import pipeline tables
-- (private.manager_import_batches, manager_import_source_rows,
-- manager_import_entity_map, manager_import_control_totals,
-- manager_import_manufacturing_costs) are intentionally kept.
drop view if exists public.purchase_invoice_source_reservations;
drop view if exists public.sales_invoice_source_reservations;
drop table if exists public.manager_import_staging;
drop table if exists private.manager_inventory_snapshot_staging;
drop table if exists private.manager_sales_line_reconciliation;
drop table if exists private.manager_legacy_production_order_conversion;
