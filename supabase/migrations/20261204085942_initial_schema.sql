-- MS Factory ERP foundation schema.
-- Apply only to the dedicated MS Factory Supabase project after it is created and verified.
-- This migration is a foundation, not a production-complete accounting implementation.

create extension if not exists pgcrypto;

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name_ar text not null,
  name_en text not null,
  base_currency char(3) not null default 'EGP',
  created_at timestamptz not null default now()
);

create table if not exists public.branches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  code text not null,
  name_ar text not null,
  name_en text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, code)
);

create table if not exists public.warehouses (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  code text not null,
  name_ar text not null,
  name_en text not null,
  warehouse_type text not null check (warehouse_type in ('raw_materials','work_in_progress','finished_goods','purchased_goods','scrap','subcontractor')),
  is_active boolean not null default true,
  unique (branch_id, code)
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  preferred_language text not null default 'ar' check (preferred_language in ('ar','en')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.roles (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name_ar text not null,
  name_en text not null
);

create table if not exists public.permissions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  description_ar text not null,
  description_en text not null
);

create table if not exists public.role_permissions (
  role_id uuid not null references public.roles(id) on delete cascade,
  permission_id uuid not null references public.permissions(id) on delete cascade,
  primary key (role_id, permission_id)
);

create table if not exists public.user_roles (
  user_id uuid not null references public.profiles(id) on delete cascade,
  role_id uuid not null references public.roles(id) on delete cascade,
  primary key (user_id, role_id)
);

create table if not exists public.user_branch_access (
  user_id uuid not null references public.profiles(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  primary key (user_id, branch_id)
);

create table if not exists public.currencies (
  code char(3) primary key,
  name_ar text not null,
  name_en text not null,
  decimal_places smallint not null default 2 check (decimal_places between 0 and 4),
  is_active boolean not null default true
);

create table if not exists public.exchange_rates (
  id uuid primary key default gen_random_uuid(),
  currency_code char(3) not null references public.currencies(code),
  rate_date date not null,
  rate_to_base numeric(20,8) not null check (rate_to_base > 0),
  created_at timestamptz not null default now(),
  unique (currency_code, rate_date)
);

create table if not exists public.parties (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  party_code text not null,
  name_ar text not null,
  name_en text,
  party_kind text not null check (party_kind in ('customer','supplier','both','subcontractor')),
  tax_number text,
  phone text,
  email text,
  credit_limit numeric(20,4) not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, party_code)
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  sku text not null,
  name_ar text not null,
  name_en text,
  product_kind text not null check (product_kind in ('raw_material','accessory','finished_good','purchased_good','service')),
  base_unit text not null,
  barcode text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, sku)
);

create table if not exists public.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  size_code text,
  color_code text,
  barcode text unique,
  attributes jsonb not null default '{}'::jsonb,
  unique (product_id, size_code, color_code)
);

create table if not exists public.boms (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id),
  version integer not null default 1 check (version > 0),
  output_quantity numeric(20,4) not null default 1 check (output_quantity > 0),
  is_active boolean not null default true,
  unique (product_id, version)
);

create table if not exists public.bom_lines (
  id uuid primary key default gen_random_uuid(),
  bom_id uuid not null references public.boms(id) on delete cascade,
  material_product_id uuid not null references public.products(id),
  quantity numeric(20,4) not null check (quantity > 0),
  expected_waste_percent numeric(7,4) not null default 0 check (expected_waste_percent between 0 and 100)
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  document_type text not null,
  document_number text not null,
  document_date date not null,
  party_id uuid references public.parties(id),
  currency_code char(3) not null references public.currencies(code),
  exchange_rate numeric(20,8) not null default 1 check (exchange_rate > 0),
  status text not null default 'draft',
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (branch_id, document_type, document_number)
);

create table if not exists public.document_lines (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  product_id uuid not null references public.products(id),
  variant_id uuid references public.product_variants(id),
  quantity numeric(20,4) not null check (quantity > 0),
  unit_price numeric(20,4) not null default 0 check (unit_price >= 0),
  discount_amount numeric(20,4) not null default 0 check (discount_amount >= 0),
  line_total numeric(20,4) not null default 0
);

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  warehouse_id uuid not null references public.warehouses(id),
  product_id uuid not null references public.products(id),
  variant_id uuid references public.product_variants(id),
  movement_date timestamptz not null default now(),
  movement_type text not null,
  quantity_in numeric(20,4) not null default 0 check (quantity_in >= 0),
  quantity_out numeric(20,4) not null default 0 check (quantity_out >= 0),
  unit_cost numeric(20,4) not null default 0 check (unit_cost >= 0),
  source_document_id uuid references public.documents(id),
  created_by uuid references public.profiles(id),
  check (not (quantity_in > 0 and quantity_out > 0))
);

create table if not exists public.production_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  order_number text not null,
  product_id uuid not null references public.products(id),
  bom_id uuid references public.boms(id),
  planned_quantity numeric(20,4) not null check (planned_quantity > 0),
  produced_quantity numeric(20,4) not null default 0 check (produced_quantity >= 0),
  status text not null default 'draft',
  planned_start date,
  planned_end date,
  created_at timestamptz not null default now(),
  unique (branch_id, order_number)
);

create table if not exists public.production_operations (
  id uuid primary key default gen_random_uuid(),
  production_order_id uuid not null references public.production_orders(id) on delete cascade,
  operation_code text not null,
  name_ar text not null,
  name_en text,
  sequence_no integer not null,
  planned_quantity numeric(20,4) not null default 0,
  completed_quantity numeric(20,4) not null default 0,
  status text not null default 'pending',
  unique (production_order_id, sequence_no)
);

create table if not exists public.subcontract_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  job_number text not null,
  subcontractor_id uuid not null references public.parties(id),
  product_id uuid not null references public.products(id),
  planned_quantity numeric(20,4) not null check (planned_quantity > 0),
  received_quantity numeric(20,4) not null default 0 check (received_quantity >= 0),
  consumed_materials jsonb not null default '[]'::jsonb,
  returned_materials jsonb not null default '[]'::jsonb,
  waste_details jsonb not null default '[]'::jsonb,
  labor_cost numeric(20,4) not null default 0 check (labor_cost >= 0),
  status text not null default 'draft',
  sent_at timestamptz,
  expected_return_date date,
  created_at timestamptz not null default now(),
  unique (branch_id, job_number)
);

create table if not exists public.journals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  journal_number text not null,
  journal_date date not null,
  description text,
  status text not null default 'draft',
  posted_at timestamptz,
  created_by uuid references public.profiles(id),
  unique (branch_id, journal_number)
);

create table if not exists public.journal_lines (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references public.journals(id) on delete cascade,
  account_code text not null,
  description text,
  debit numeric(20,4) not null default 0 check (debit >= 0),
  credit numeric(20,4) not null default 0 check (credit >= 0),
  currency_code char(3) not null references public.currencies(code),
  exchange_rate numeric(20,8) not null default 1 check (exchange_rate > 0),
  check (not (debit > 0 and credit > 0))
);

create table if not exists public.approval_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  entity_type text not null,
  entity_id uuid not null,
  requested_by uuid references public.profiles(id),
  approved_by uuid references public.profiles(id),
  status text not null default 'pending',
  requested_at timestamptz not null default now(),
  decided_at timestamptz
);

create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id),
  branch_id uuid references public.branches(id),
  actor_id uuid references public.profiles(id),
  action text not null,
  entity_type text not null,
  entity_id uuid,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);



-- Security baseline: enable RLS on every exposed table immediately.
-- No client policies are added yet, so anon/authenticated access remains denied
-- until the verified organization/branch membership model is implemented.
alter table public.organizations enable row level security;
alter table public.branches enable row level security;
alter table public.warehouses enable row level security;
alter table public.profiles enable row level security;
alter table public.roles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.user_roles enable row level security;
alter table public.user_branch_access enable row level security;
alter table public.currencies enable row level security;
alter table public.exchange_rates enable row level security;
alter table public.parties enable row level security;
alter table public.products enable row level security;
alter table public.product_variants enable row level security;
alter table public.boms enable row level security;
alter table public.bom_lines enable row level security;
alter table public.documents enable row level security;
alter table public.document_lines enable row level security;
alter table public.stock_movements enable row level security;
alter table public.production_orders enable row level security;
alter table public.production_operations enable row level security;
alter table public.subcontract_jobs enable row level security;
alter table public.journals enable row level security;
alter table public.journal_lines enable row level security;
alter table public.approval_requests enable row level security;
alter table public.audit_log enable row level security;
