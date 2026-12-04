-- MS Factory ERP - manufacturing and subcontracting workflow foundation.
-- Prepare only. Apply only to the dedicated MS Factory Supabase project after review.

create table if not exists public.production_order_materials (
  id uuid primary key default gen_random_uuid(),
  production_order_id uuid not null references public.production_orders(id) on delete cascade,
  material_product_id uuid not null references public.products(id),
  variant_id uuid references public.product_variants(id),
  unit_code text not null references public.units_of_measure(code),
  planned_quantity numeric(20,4) not null check (planned_quantity > 0),
  issued_quantity numeric(20,4) not null default 0 check (issued_quantity >= 0),
  consumed_quantity numeric(20,4) not null default 0 check (consumed_quantity >= 0),
  returned_quantity numeric(20,4) not null default 0 check (returned_quantity >= 0),
  waste_quantity numeric(20,4) not null default 0 check (waste_quantity >= 0),
  unit_cost numeric(20,4) not null default 0 check (unit_cost >= 0),
  check (consumed_quantity + returned_quantity + waste_quantity <= issued_quantity)
);

create table if not exists public.production_receipts (
  id uuid primary key default gen_random_uuid(),
  production_order_id uuid not null references public.production_orders(id) on delete cascade,
  product_id uuid not null references public.products(id),
  variant_id uuid references public.product_variants(id),
  warehouse_id uuid not null references public.warehouses(id),
  receipt_date date not null,
  received_quantity numeric(20,4) not null check (received_quantity > 0),
  accepted_quantity numeric(20,4) not null check (accepted_quantity >= 0),
  rejected_quantity numeric(20,4) not null default 0 check (rejected_quantity >= 0),
  created_by uuid references public.profiles(id),
  notes text,
  created_at timestamptz not null default now(),
  check (accepted_quantity + rejected_quantity = received_quantity)
);

create table if not exists public.production_cost_entries (
  id uuid primary key default gen_random_uuid(),
  production_order_id uuid not null references public.production_orders(id) on delete cascade,
  cost_type text not null check (cost_type in ('labor','overhead','other')),
  description text not null,
  amount numeric(20,4) not null check (amount >= 0),
  currency_code char(3) not null references public.currencies(code),
  exchange_rate numeric(20,8) not null default 1 check (exchange_rate > 0),
  cost_date date not null,
  created_by uuid references public.profiles(id)
);

create table if not exists public.subcontract_job_material_transactions (
  id uuid primary key default gen_random_uuid(),
  subcontract_job_id uuid not null references public.subcontract_jobs(id) on delete cascade,
  movement_type text not null check (movement_type in ('sent','consumed','returned','waste')),
  product_id uuid not null references public.products(id),
  variant_id uuid references public.product_variants(id),
  quantity numeric(20,4) not null check (quantity > 0),
  unit_code text not null references public.units_of_measure(code),
  unit_cost numeric(20,4) not null default 0 check (unit_cost >= 0),
  warehouse_id uuid references public.warehouses(id),
  stock_movement_id uuid references public.stock_movements(id),
  transaction_date date not null,
  reference text,
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check (
    (movement_type in ('sent','returned') and warehouse_id is not null)
    or movement_type in ('consumed','waste')
  )
);

create table if not exists public.subcontract_job_receipts (
  id uuid primary key default gen_random_uuid(),
  subcontract_job_id uuid not null references public.subcontract_jobs(id) on delete cascade,
  product_id uuid not null references public.products(id),
  variant_id uuid references public.product_variants(id),
  warehouse_id uuid not null references public.warehouses(id),
  receipt_date date not null,
  received_quantity numeric(20,4) not null check (received_quantity > 0),
  accepted_quantity numeric(20,4) not null check (accepted_quantity >= 0),
  rejected_quantity numeric(20,4) not null default 0 check (rejected_quantity >= 0),
  unit_cost numeric(20,4) not null default 0 check (unit_cost >= 0),
  notes text,
  received_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check (accepted_quantity + rejected_quantity = received_quantity)
);

create table if not exists public.subcontract_job_costs (
  id uuid primary key default gen_random_uuid(),
  subcontract_job_id uuid not null references public.subcontract_jobs(id) on delete cascade,
  cost_type text not null check (cost_type in ('labor','transport','other')),
  description text not null,
  amount numeric(20,4) not null check (amount >= 0),
  currency_code char(3) not null references public.currencies(code),
  exchange_rate numeric(20,8) not null default 1 check (exchange_rate > 0),
  cost_date date not null,
  created_by uuid references public.profiles(id)
);

create index if not exists production_materials_order_idx
  on public.production_order_materials(production_order_id);
create index if not exists production_receipts_order_idx
  on public.production_receipts(production_order_id, receipt_date);
create index if not exists subcontract_materials_job_idx
  on public.subcontract_job_material_transactions(subcontract_job_id, transaction_date);
create index if not exists subcontract_receipts_job_idx
  on public.subcontract_job_receipts(subcontract_job_id, receipt_date);
create index if not exists subcontract_costs_job_idx
  on public.subcontract_job_costs(subcontract_job_id, cost_date);

alter table public.production_order_materials enable row level security;
alter table public.production_receipts enable row level security;
alter table public.production_cost_entries enable row level security;
alter table public.subcontract_job_material_transactions enable row level security;
alter table public.subcontract_job_receipts enable row level security;
alter table public.subcontract_job_costs enable row level security;

comment on table public.subcontract_job_material_transactions is
  'Detailed subcontractor material reconciliation: sent, consumed, returned and wasted quantities. Sent/returned entries must be paired with stock movements when posted.';
comment on table public.subcontract_job_receipts is
  'Accepted/rejected output receipts from external manufacturers. Accepted quantities enter the designated warehouse only when posted.';
