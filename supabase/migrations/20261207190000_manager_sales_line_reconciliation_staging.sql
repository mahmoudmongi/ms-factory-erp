begin;
alter table public.document_lines
  add column if not exists legacy_source_item_name text;

create table if not exists private.manager_sales_line_reconciliation (
  id uuid primary key default gen_random_uuid(),
  batch_code text not null,
  source_row_no integer not null,
  document_number text not null,
  document_date date not null,
  item_name text not null,
  quantity numeric not null,
  line_total numeric not null,
  status text not null default 'pending',
  candidate_count integer,
  note text,
  created_at timestamptz not null default now(),
  unique(batch_code,source_row_no),
  constraint manager_sales_line_reconciliation_status_check
    check (status in ('matched','ambiguous','unmatched','discount'))
);
alter table private.manager_sales_line_reconciliation enable row level security;
commit;