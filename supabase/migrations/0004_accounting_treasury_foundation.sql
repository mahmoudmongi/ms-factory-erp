-- MS Factory ERP - general ledger and treasury foundation.
-- Prepare only. Apply to the dedicated MS Factory Supabase project after authorization policies are reviewed.

create table if not exists public.chart_of_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  parent_account_id uuid references public.chart_of_accounts(id),
  account_code text not null,
  name_ar text not null,
  name_en text not null,
  account_type text not null check (account_type in ('asset','liability','equity','revenue','expense','cost_of_sales')),
  normal_balance text not null check (normal_balance in ('debit','credit')),
  allow_posting boolean not null default true,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, account_code),
  check (parent_account_id is null or parent_account_id <> id)
);

alter table public.journal_lines
  add column if not exists account_id uuid references public.chart_of_accounts(id);

create index if not exists chart_of_accounts_parent_idx
  on public.chart_of_accounts(organization_id, parent_account_id);

create table if not exists public.financial_periods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  period_code text not null,
  start_date date not null,
  end_date date not null,
  status text not null default 'open' check (status in ('open','closed')),
  closed_by uuid references public.profiles(id),
  closed_at timestamptz,
  unique (organization_id, period_code),
  check (end_date >= start_date)
);

create table if not exists public.cash_boxes (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  account_code text not null,
  name_ar text not null,
  name_en text not null,
  currency_code char(3) not null references public.currencies(code),
  gl_account_id uuid not null references public.chart_of_accounts(id),
  is_active boolean not null default true,
  unique (branch_id, account_code)
);

create table if not exists public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  bank_code text not null,
  bank_name_ar text not null,
  bank_name_en text not null,
  account_name text not null,
  account_number text,
  iban text,
  currency_code char(3) not null references public.currencies(code),
  gl_account_id uuid not null references public.chart_of_accounts(id),
  is_active boolean not null default true,
  unique (branch_id, bank_code)
);

create table if not exists public.cash_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  document_type text not null check (document_type in ('receipt','payment')),
  document_number text not null,
  document_date date not null,
  party_id uuid references public.parties(id),
  payment_method text not null check (payment_method in ('cash','bank','check','wallet')),
  cash_box_id uuid references public.cash_boxes(id),
  bank_account_id uuid references public.bank_accounts(id),
  currency_code char(3) not null references public.currencies(code),
  exchange_rate numeric(20,8) not null default 1 check (exchange_rate > 0),
  amount numeric(20,4) not null check (amount > 0),
  reference_number text,
  notes text,
  status text not null default 'draft' check (status in ('draft','approved','posted','cancelled')),
  journal_id uuid references public.journals(id),
  created_by uuid references public.profiles(id),
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (branch_id, document_type, document_number),
  check (
    (payment_method = 'cash' and cash_box_id is not null and bank_account_id is null)
    or (payment_method in ('bank','check','wallet') and bank_account_id is not null and cash_box_id is null)
  )
);

create table if not exists public.cash_document_allocations (
  id uuid primary key default gen_random_uuid(),
  cash_document_id uuid not null references public.cash_documents(id) on delete cascade,
  invoice_document_id uuid not null references public.documents(id),
  allocated_amount numeric(20,4) not null check (allocated_amount > 0),
  unique (cash_document_id, invoice_document_id)
);

create table if not exists public.bank_reconciliations (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references public.bank_accounts(id),
  statement_date date not null,
  statement_opening_balance numeric(20,4) not null default 0,
  statement_closing_balance numeric(20,4) not null,
  status text not null default 'draft' check (status in ('draft','in_review','completed')),
  prepared_by uuid references public.profiles(id),
  reviewed_by uuid references public.profiles(id),
  completed_at timestamptz,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.bank_reconciliation_lines (
  id uuid primary key default gen_random_uuid(),
  reconciliation_id uuid not null references public.bank_reconciliations(id) on delete cascade,
  cash_document_id uuid references public.cash_documents(id),
  transaction_date date not null,
  description text,
  statement_debit numeric(20,4) not null default 0 check (statement_debit >= 0),
  statement_credit numeric(20,4) not null default 0 check (statement_credit >= 0),
  matched boolean not null default false,
  check (not (statement_debit > 0 and statement_credit > 0))
);

create index if not exists cash_documents_branch_date_idx
  on public.cash_documents(branch_id, document_date desc);
create index if not exists cash_documents_party_idx
  on public.cash_documents(party_id, document_date desc);
create index if not exists cash_allocations_invoice_idx
  on public.cash_document_allocations(invoice_document_id);

alter table public.chart_of_accounts enable row level security;
alter table public.financial_periods enable row level security;
alter table public.cash_boxes enable row level security;
alter table public.bank_accounts enable row level security;
alter table public.cash_documents enable row level security;
alter table public.cash_document_allocations enable row level security;
alter table public.bank_reconciliations enable row level security;
alter table public.bank_reconciliation_lines enable row level security;

comment on table public.journals is
  'General ledger journals. Posting must validate an open financial period and equal debit/credit totals before changing status.';
comment on table public.cash_documents is
  'Cash receipts and payments. Posting must create a balanced journal and reconcile allocations in one database transaction.';
comment on table public.bank_reconciliations is
  'Bank statement reconciliation. Completion requires all statement lines to be matched or explicitly explained.';
