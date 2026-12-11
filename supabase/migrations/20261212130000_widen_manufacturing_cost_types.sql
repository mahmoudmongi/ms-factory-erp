-- The manufacturing UI offers additional cost types (freight, transport,
-- tips, fees, packaging, overhead) but the original cost_type check
-- constraints on production_cost_entries / subcontract_job_costs only
-- allowed four values each, so saving those types failed with
-- subcontract_job_costs_cost_type_check / production_cost_entries_cost_type_check.
-- Align both tables on the full list the UI exposes. Rows are unaffected
-- (new constraint is a superset of both old ones).

alter table public.production_cost_entries
  drop constraint production_cost_entries_cost_type_check;
alter table public.production_cost_entries
  add constraint production_cost_entries_cost_type_check
  check (cost_type in (
    'labor','overhead','other','outsourced_operation',
    'transport','freight','tips','fees','packaging'
  ));

alter table public.subcontract_job_costs
  drop constraint subcontract_job_costs_cost_type_check;
alter table public.subcontract_job_costs
  add constraint subcontract_job_costs_cost_type_check
  check (cost_type in (
    'labor','overhead','other','outsourced_operation',
    'transport','freight','tips','fees','packaging'
  ));
