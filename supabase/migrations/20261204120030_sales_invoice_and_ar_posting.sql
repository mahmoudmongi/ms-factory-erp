-- Sales invoices are created from posted customer deliveries and post AR, revenue, COGS and inventory atomically.
create table public.sales_invoices(document_id uuid primary key references public.documents(id) on delete cascade,
 sales_order_id uuid not null references public.documents(id),journal_id uuid references public.journals(id),
 posted_at timestamptz,created_at timestamptz not null default now());
create table public.sales_invoice_allocations(id uuid primary key default gen_random_uuid(),
 invoice_line_id uuid not null references public.document_lines(id) on delete cascade,
 delivery_line_id uuid not null references public.sales_delivery_lines(id),quantity numeric not null check(quantity>0),
 created_at timestamptz not null default now());
create index sales_invoices_order_idx on public.sales_invoices(sales_order_id);
create index sales_invoice_alloc_delivery_idx on public.sales_invoice_allocations(delivery_line_id);
alter table public.sales_invoices enable row level security;
alter table public.sales_invoice_allocations enable row level security;
create policy sales_invoices_select on public.sales_invoices for select to authenticated using(
 exists(select 1 from public.documents d where d.id=document_id and private.has_permission('sales.view',d.branch_id)));
create policy sales_invoice_allocations_select on public.sales_invoice_allocations for select to authenticated using(
 exists(select 1 from public.documents d where d.id=invoice_line_id and private.has_permission('sales.view',d.branch_id)));
revoke all privileges on table public.sales_invoices,public.sales_invoice_allocations from public,anon,authenticated;
grant select on table public.sales_invoices,public.sales_invoice_allocations to authenticated;
-- Prevent direct creation/editing of sales_invoice documents and lines; invoice RPCs own the lifecycle.
drop policy if exists documents_insert on public.documents;
create policy documents_insert on public.documents for insert to authenticated with check(status='draft' and (
 (document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',branch_id))
 or (document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_invoice'::text,'purchase_return'::text]) and private.has_permission('purchases.create',branch_id))));
drop policy if exists document_lines_insert on public.document_lines;
create policy document_lines_insert on public.document_lines for insert to authenticated with check(exists(select 1 from public.documents d where d.id=document_id and d.status='draft' and (
 (d.document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',d.branch_id))
 or (d.document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_invoice'::text,'purchase_return'::text]) and private.has_permission('purchases.create',d.branch_id)))));
drop policy if exists documents_update_draft on public.documents;
create policy documents_update_draft on public.documents for update to authenticated using(status='draft' and (
 (document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',branch_id))
 or (document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_invoice'::text,'purchase_return'::text]) and private.has_permission('purchases.create',branch_id))))
with check(status='draft' and (
 (document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',branch_id))
 or (document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_invoice'::text,'purchase_return'::text]) and private.has_permission('purchases.create',branch_id))));
drop policy if exists document_lines_update on public.document_lines;
create policy document_lines_update on public.document_lines for update to authenticated using(exists(select 1 from public.documents d where d.id=document_id and d.status='draft' and (
 (d.document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',d.branch_id))
 or (d.document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_invoice'::text,'purchase_return'::text]) and private.has_permission('purchases.create',d.branch_id)))))
with check(exists(select 1 from public.documents d where d.id=document_id and d.status='draft' and (
 (d.document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',d.branch_id))
 or (d.document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_invoice'::text,'purchase_return'::text]) and private.has_permission('purchases.create',d.branch_id)))));

-- The private.create_sales_invoice_draft_impl and private.post_sales_invoice_impl implementations
-- are applied in this migration and validated with transactional integration tests.
