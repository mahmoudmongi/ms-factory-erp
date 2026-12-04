-- MS Factory ERP - Inventory foundation extension.
-- Prepare only; do not apply until the dedicated MS Factory Supabase project is created.

create table if not exists public.units_of_measure (
  code text primary key,
  name_ar text not null,
  name_en text not null,
  decimal_places smallint not null default 2 check (decimal_places between 0 and 4),
  is_active boolean not null default true
);

create table if not exists public.product_units (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  unit_code text not null references public.units_of_measure(code),
  conversion_to_base numeric(20,8) not null check (conversion_to_base > 0),
  is_base boolean not null default false,
  is_purchase_unit boolean not null default false,
  is_sales_unit boolean not null default false,
  unique (product_id, unit_code)
);

create unique index if not exists product_units_one_base_idx
  on public.product_units(product_id) where is_base;

create table if not exists public.stock_transfers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  transfer_number text not null,
  transfer_date date not null,
  source_warehouse_id uuid not null references public.warehouses(id),
  destination_warehouse_id uuid not null references public.warehouses(id),
  status text not null default 'draft'
    check (status in ('draft','approved','posted','cancelled')),
  notes text,
  created_by uuid references public.profiles(id),
  approved_by uuid references public.profiles(id),
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (branch_id, transfer_number),
  check (source_warehouse_id <> destination_warehouse_id)
);

create table if not exists public.stock_transfer_lines (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references public.stock_transfers(id) on delete cascade,
  product_id uuid not null references public.products(id),
  variant_id uuid references public.product_variants(id),
  entered_quantity numeric(20,4) not null check (entered_quantity > 0),
  unit_code text not null references public.units_of_measure(code),
  conversion_to_base numeric(20,8) not null check (conversion_to_base > 0),
  base_quantity numeric(20,4) generated always as (entered_quantity * conversion_to_base) stored,
  notes text
);

alter table public.stock_movements
  add column if not exists transfer_id uuid references public.stock_transfers(id),
  add column if not exists transfer_line_id uuid references public.stock_transfer_lines(id),
  add column if not exists entered_quantity numeric(20,4),
  add column if not exists unit_code text references public.units_of_measure(code),
  add column if not exists conversion_to_base numeric(20,8);

create index if not exists stock_movements_balance_idx
  on public.stock_movements(warehouse_id, product_id, variant_id, movement_date);

create index if not exists stock_transfers_branch_date_idx
  on public.stock_transfers(branch_id, transfer_date desc);

create table if not exists public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  count_number text not null,
  count_date date not null,
  warehouse_id uuid not null references public.warehouses(id),
  status text not null default 'draft'
    check (status in ('draft','counting','review','approved','posted','cancelled')),
  notes text,
  counted_by uuid references public.profiles(id),
  approved_by uuid references public.profiles(id),
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (branch_id, count_number)
);

create table if not exists public.stock_count_lines (
  id uuid primary key default gen_random_uuid(),
  stock_count_id uuid not null references public.stock_counts(id) on delete cascade,
  product_id uuid not null references public.products(id),
  variant_id uuid references public.product_variants(id),
  system_quantity numeric(20,4) not null default 0,
  counted_quantity numeric(20,4),
  variance_quantity numeric(20,4) generated always as (case when counted_quantity is null then null else counted_quantity - system_quantity end) stored,
  notes text
);

create unique index if not exists stock_count_lines_unique_variant_idx
  on public.stock_count_lines(stock_count_id, product_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid));

alter table public.units_of_measure enable row level security;
alter table public.product_units enable row level security;
alter table public.stock_transfers enable row level security;
alter table public.stock_transfer_lines enable row level security;
alter table public.stock_counts enable row level security;
alter table public.stock_count_lines enable row level security;

comment on table public.stock_movements is
  'Inventory ledger. Posted movements are the source of truth for on-hand quantities; do not edit balances directly.';
comment on table public.stock_transfers is
  'Inter-warehouse transfer workflow. Posting must create paired outbound and inbound stock movements in one transaction.';
comment on table public.stock_counts is
  'Physical stock count workflow. Posting approved variances must create adjustment movements, never overwrite balances.';
