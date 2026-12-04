drop policy if exists sales_invoice_allocations_select on public.sales_invoice_allocations;
create policy sales_invoice_allocations_select on public.sales_invoice_allocations for select to authenticated using(
 exists(select 1 from public.document_lines il join public.documents d on d.id=il.document_id
 where il.id=sales_invoice_allocations.invoice_line_id and
 (private.has_permission('sales.view',d.branch_id) or private.has_permission('sales.create',d.branch_id) or private.has_permission('sales.post',d.branch_id))));
drop policy if exists sales_invoices_select on public.sales_invoices;
create policy sales_invoices_select on public.sales_invoices for select to authenticated using(
 exists(select 1 from public.documents d where d.id=sales_invoices.document_id and
 (private.has_permission('sales.view',d.branch_id) or private.has_permission('sales.create',d.branch_id) or private.has_permission('sales.post',d.branch_id))));
-- Replace the invoice posting helper with the validated aggregate-based allocation and accounting implementation.
-- See the database function body for the applied definition.
