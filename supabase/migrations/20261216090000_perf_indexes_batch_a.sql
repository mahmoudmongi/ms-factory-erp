-- Performance indexes (batch A) for proven hot predicates from the
-- 2026-12-16 conflict audit (C6/M4). Index-only: no data, formula, RLS or
-- behavior change. All names are new; IF NOT EXISTS keeps replay idempotent.
-- Verified against the prior covering-index migration
-- 20261215120000_covering_indexes_perf.sql (no overlap below).

-- Inventory movement ledger: branch + date-range filter, newest-first paging
-- (InventoryPage movement queries order by movement_date desc, id desc).
create index if not exists stock_movements_branch_date_idx
  on public.stock_movements(branch_id, movement_date desc, id desc);

-- Product movement card / per-product history within a branch.
create index if not exists stock_movements_branch_product_date_idx
  on public.stock_movements(branch_id, product_id, movement_date desc, id desc);

-- Production stage pickers list newest orders/jobs per branch.
create index if not exists production_orders_branch_created_idx
  on public.production_orders(branch_id, created_at desc, id desc);

create index if not exists subcontract_jobs_branch_created_idx
  on public.subcontract_jobs(branch_id, created_at desc, id desc);

-- Active catalog lookups per organization (pickers order by sku).
create index if not exists products_org_active_sku_idx
  on public.products(organization_id, is_active, sku);

-- Party statements filter documents by party within the organization,
-- newest first.
create index if not exists documents_org_party_date_idx
  on public.documents(organization_id, party_id, document_date desc, id desc);

-- Journal description prefix searches (LIKE 'x%'); text_pattern_ops needs
-- no extension and is safe on a clean PGlite replay. Substring (%x%)
-- trigram search is deferred to the measured phase-2 audit.
create index if not exists journals_description_prefix_idx
  on public.journals(description text_pattern_ops);
