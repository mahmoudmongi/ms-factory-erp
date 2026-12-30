-- Backfill objects that exist on Test/Production but were never captured by a migration.
create table if not exists public.subcontract_job_costs (
  id uuid default gen_random_uuid() not null,
  subcontract_job_id uuid not null,
  cost_type text not null,
  description text not null,
  amount numeric(20,4) not null,
  currency_code character(3) not null,
  exchange_rate numeric(20,8) default 1 not null,
  cost_date date not null,
  created_by uuid,
  journal_id uuid,
  production_rework_order_id uuid,
  rework_reference text,
  branch_id uuid not null,
  cost_center_id uuid,
  production_operation_id uuid,
  manager_source_line_key text,
  manager_source_allocation_key text,
  constraint subcontract_job_costs_amount_check CHECK ((amount >= (0)::numeric)),
  constraint subcontract_job_costs_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES branches(id),
  constraint subcontract_job_costs_cost_center_id_fkey FOREIGN KEY (cost_center_id) REFERENCES cost_centers(id),
  constraint subcontract_job_costs_cost_type_check CHECK ((cost_type = ANY (ARRAY['labor'::text, 'overhead'::text, 'other'::text, 'outsourced_operation'::text, 'transport'::text, 'freight'::text, 'tips'::text, 'fees'::text, 'packaging'::text]))),
  constraint subcontract_job_costs_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id),
  constraint subcontract_job_costs_currency_code_fkey FOREIGN KEY (currency_code) REFERENCES currencies(code),
  constraint subcontract_job_costs_exchange_rate_check CHECK ((exchange_rate > (0)::numeric)),
  constraint subcontract_job_costs_journal_id_fkey FOREIGN KEY (journal_id) REFERENCES journals(id),
  constraint subcontract_job_costs_pkey PRIMARY KEY (id),
  constraint subcontract_job_costs_production_operation_id_fkey FOREIGN KEY (production_operation_id) REFERENCES production_operations(id) ON DELETE RESTRICT,
  constraint subcontract_job_costs_production_rework_order_id_fkey FOREIGN KEY (production_rework_order_id) REFERENCES production_rework_orders(id) ON DELETE RESTRICT,
  constraint subcontract_job_costs_subcontract_job_id_fkey FOREIGN KEY (subcontract_job_id) REFERENCES subcontract_jobs(id) ON DELETE CASCADE
);

alter table public.subcontract_job_costs enable row level security;

create index if not exists subcontract_costs_job_idx ON public.subcontract_job_costs USING btree (subcontract_job_id, cost_date);
create index if not exists idx_fk_55bc456ce74e88742b ON public.subcontract_job_costs USING btree (currency_code);
create index if not exists idx_fk_558e38915eec91ee5d ON public.subcontract_job_costs USING btree (created_by);
create index if not exists idx_fk_9be28e4ebb7e4f216c ON public.subcontract_job_costs USING btree (journal_id);
create unique index if not exists subcontract_job_costs_rework_reference_uidx ON public.subcontract_job_costs USING btree (production_rework_order_id, rework_reference) WHERE ((production_rework_order_id IS NOT NULL) AND (rework_reference IS NOT NULL));
create index if not exists subcontract_job_costs_branch_idx ON public.subcontract_job_costs USING btree (branch_id);
create index if not exists subcontract_job_costs_cost_center_idx ON public.subcontract_job_costs USING btree (cost_center_id) WHERE (cost_center_id IS NOT NULL);
create unique index if not exists subcontract_job_costs_manager_allocation_uq ON public.subcontract_job_costs USING btree (manager_source_allocation_key) WHERE (manager_source_allocation_key IS NOT NULL);
create index if not exists subcontract_job_costs_production_operation_idx ON public.subcontract_job_costs USING btree (production_operation_id) WHERE (production_operation_id IS NOT NULL);

drop policy if exists subcontract_costs_insert on public.subcontract_job_costs;
create policy subcontract_costs_insert on public.subcontract_job_costs for INSERT to authenticated with check ((EXISTS ( SELECT 1
   FROM subcontract_jobs j
  WHERE ((j.id = subcontract_job_costs.subcontract_job_id) AND private.has_permission('subcontracting.manage'::text, j.branch_id)))));
drop policy if exists subcontract_job_costs_select on public.subcontract_job_costs;
create policy subcontract_job_costs_select on public.subcontract_job_costs for SELECT to authenticated using (((EXISTS ( SELECT 1
   FROM subcontract_jobs j
  WHERE ((j.id = subcontract_job_costs.subcontract_job_id) AND private.has_any_permission(ARRAY['subcontracting.view'::text, 'subcontracting.manage'::text, 'accounting.view'::text, 'reports.view'::text], j.branch_id)))) OR ((production_rework_order_id IS NOT NULL) AND private.has_permission('quality.view'::text, branch_id))));

CREATE OR REPLACE FUNCTION private.refresh_subcontract_job_labor_cost(p_job_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
  update public.subcontract_jobs j
     set labor_cost = coalesce((
           select sum(c.amount) from public.subcontract_job_costs c where c.subcontract_job_id = j.id
         ), 0)
   where j.id = p_job_id;
$function$
;

grant select, insert, update, delete on public.subcontract_job_costs to authenticated;
revoke all on public.subcontract_job_costs from anon;
