-- Tighten document type authorization and keep stock ledger writes behind posting routines.
drop policy if exists documents_update_draft on public.documents;
create policy documents_update_draft on public.documents for update to authenticated
using (
  status = 'draft'
  and (
    (document_type in ('sales','sales_order','sales_invoice','sales_return') and private.has_permission('sales.create', branch_id))
    or
    (document_type in ('purchase','purchase_order','purchase_invoice','purchase_return') and private.has_permission('purchases.create', branch_id))
  )
)
with check (
  status = 'draft'
  and (
    (document_type in ('sales','sales_order','sales_invoice','sales_return') and private.has_permission('sales.create', branch_id))
    or
    (document_type in ('purchase','purchase_order','purchase_invoice','purchase_return') and private.has_permission('purchases.create', branch_id))
  )
);

drop policy if exists document_lines_insert on public.document_lines;
create policy document_lines_insert on public.document_lines for insert to authenticated
with check (
  exists (
    select 1 from public.documents d
    where d.id = document_id and d.status = 'draft'
      and (
        (d.document_type in ('sales','sales_order','sales_invoice','sales_return') and private.has_permission('sales.create', d.branch_id))
        or
        (d.document_type in ('purchase','purchase_order','purchase_invoice','purchase_return') and private.has_permission('purchases.create', d.branch_id))
      )
  )
);

drop policy if exists document_lines_update on public.document_lines;
create policy document_lines_update on public.document_lines for update to authenticated
using (
  exists (
    select 1 from public.documents d
    where d.id = document_id and d.status = 'draft'
      and (
        (d.document_type in ('sales','sales_order','sales_invoice','sales_return') and private.has_permission('sales.create', d.branch_id))
        or
        (d.document_type in ('purchase','purchase_order','purchase_invoice','purchase_return') and private.has_permission('purchases.create', d.branch_id))
      )
  )
)
with check (
  exists (
    select 1 from public.documents d
    where d.id = document_id and d.status = 'draft'
      and (
        (d.document_type in ('sales','sales_order','sales_invoice','sales_return') and private.has_permission('sales.create', d.branch_id))
        or
        (d.document_type in ('purchase','purchase_order','purchase_invoice','purchase_return') and private.has_permission('purchases.create', d.branch_id))
      )
  )
);

-- No direct client inserts into the stock ledger or physical production receipt ledgers.
-- Transaction-safe posting RPCs will create the paired stock movements atomically.
drop policy if exists stock_movements_insert on public.stock_movements;
drop policy if exists production_receipts_insert on public.production_receipts;
drop policy if exists subcontract_materials_insert on public.subcontract_job_material_transactions;
drop policy if exists subcontract_receipts_insert on public.subcontract_job_receipts;

comment on table public.stock_movements is
  'Append-only inventory ledger. Client inserts are blocked; only validated posting routines may create stock movements.';
comment on table public.production_receipts is
  'Production receipt records. Direct client inserts are blocked until transaction-safe posting routines create the matching accepted-stock movement.';
comment on table public.subcontract_job_material_transactions is
  'Subcontractor material reconciliation records. Direct client inserts are blocked until transaction-safe dispatch/return/consumption routines are available.';
comment on table public.subcontract_job_receipts is
  'Subcontractor output receipt records. Direct client inserts are blocked until transaction-safe posting routines create the matching accepted-stock movement.';
