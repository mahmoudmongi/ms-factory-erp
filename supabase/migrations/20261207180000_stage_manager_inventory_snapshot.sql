create table if not exists private.manager_inventory_snapshot_staging (
  id bigserial primary key,
  import_batch text not null,
  source_file text not null,
  source_sheet text not null default 'Sheet1',
  source_row integer not null,
  source_item_key text not null,
  product_id uuid not null references public.products(id),
  organization_id uuid not null,
  item_name text not null,
  category text,
  source_unit_name text,
  quantity_on_hand numeric not null,
  quantity_owned numeric not null,
  average_cost numeric,
  total_cost numeric not null,
  snapshot_date date,
  status text not null default 'pending_snapshot_date',
  review_note text,
  created_at timestamptz not null default now(),
  constraint manager_inventory_snapshot_staging_batch_item_uq unique(import_batch, source_item_key),
  constraint manager_inventory_snapshot_staging_status_ck check (status in ('pending_snapshot_date','pending_review','ready_for_opening_balance','excluded')),
  constraint manager_inventory_snapshot_staging_qty_ck check (quantity_owned = quantity_on_hand)
);
alter table private.manager_inventory_snapshot_staging enable row level security;
revoke all on table private.manager_inventory_snapshot_staging from anon, authenticated;
