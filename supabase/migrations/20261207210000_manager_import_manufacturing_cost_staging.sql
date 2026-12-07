create table if not exists private.manager_import_manufacturing_costs (
 id uuid primary key default gen_random_uuid(),
 batch_id uuid not null,
 source_row_number integer not null,
 source_invoice_reference text,
 source_invoice_date date,
 source_supplier_name text,
 source_account text not null,
 source_description text,
 source_quantity numeric,
 source_unit_price numeric,
 source_amount numeric not null,
 currency_code text not null default 'EGP',
 destination_type text check (destination_type in ('production_order','subcontract_job')),
 production_order_id uuid references public.production_orders(id) on delete restrict,
 subcontract_job_id uuid references public.subcontract_jobs(id) on delete restrict,
 production_cost_entry_id uuid references public.production_cost_entries(id) on delete restrict,
 subcontract_job_cost_id uuid references public.subcontract_job_costs(id) on delete restrict,
 review_status text not null default 'pending_review'
   check (review_status in ('pending_review','linked','loaded','held','rejected')),
 review_note text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint manager_import_manufacturing_cost_source_fk
   foreign key (batch_id,source_row_number)
   references private.manager_import_source_rows(batch_id,source_row_number) on delete cascade,
 constraint manager_import_manufacturing_cost_destination_check check (
   (destination_type is null and production_order_id is null and subcontract_job_id is null)
   or (destination_type='production_order' and production_order_id is not null and subcontract_job_id is null)
   or (destination_type='subcontract_job' and subcontract_job_id is not null and production_order_id is null)
 ),
 constraint manager_import_manufacturing_cost_loaded_check check (
   review_status <> 'loaded'
   or (destination_type='production_order' and production_cost_entry_id is not null and subcontract_job_cost_id is null)
   or (destination_type='subcontract_job' and subcontract_job_cost_id is not null and production_cost_entry_id is null)
 )
);
create unique index if not exists manager_import_manufacturing_cost_source_uq
 on private.manager_import_manufacturing_costs(batch_id,source_row_number);
create index if not exists manager_import_manufacturing_cost_pending_idx
 on private.manager_import_manufacturing_costs(review_status,source_invoice_date);
create index if not exists manager_import_manufacturing_cost_production_idx
 on private.manager_import_manufacturing_costs(production_order_id) where production_order_id is not null;
create index if not exists manager_import_manufacturing_cost_subcontract_idx
 on private.manager_import_manufacturing_costs(subcontract_job_id) where subcontract_job_id is not null;
alter table private.manager_import_manufacturing_costs enable row level security;
revoke all on private.manager_import_manufacturing_costs from public,anon,authenticated;
comment on table private.manager_import_manufacturing_costs is
 'Staging and review ledger for outsourced manufacturing and production petty-expense source lines. Never treated as purchase invoices; only loaded after explicit verified production/subcontract linkage.';
