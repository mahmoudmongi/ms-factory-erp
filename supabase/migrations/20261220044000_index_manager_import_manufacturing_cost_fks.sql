-- Cover the two foreign keys on the private Manager import staging table.
-- The table is currently empty; indexes improve FK maintenance and future
-- administrative joins. Test already has these indexes; Production does not.
begin;

create index if not exists idx_manager_import_mfg_costs_production_cost_entry_id
  on private.manager_import_manufacturing_costs(production_cost_entry_id);

create index if not exists idx_manager_import_mfg_costs_subcontract_job_cost_id
  on private.manager_import_manufacturing_costs(subcontract_job_cost_id);

commit;
