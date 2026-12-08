-- Supports the default invoice register order without sorting the branch's full invoice set.
create index if not exists documents_invoice_register_branch_date_idx
on public.documents (branch_id, document_type, document_date desc, id desc)
where document_type in ('sales_invoice','purchase_invoice');
