-- Allow external subcontract operation service costs to be classified explicitly.
-- This is required by receive_subcontract_external_operation_impl.

alter table public.subcontract_job_costs
  drop constraint if exists subcontract_job_costs_cost_type_check;

alter table public.subcontract_job_costs
  add constraint subcontract_job_costs_cost_type_check
  check (cost_type = any (array['labor'::text,'transport'::text,'other'::text,'outsourced_operation'::text]));
