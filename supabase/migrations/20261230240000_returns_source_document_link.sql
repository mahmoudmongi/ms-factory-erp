-- Returns imported from Manager carry no link to the original invoice (the
-- export never included it), so the invoice and the invoice allocation must be
-- optional for them; source_document_id then holds the real link, one voucher
-- per imported document.
alter table public.sales_returns add column if not exists source_document_id uuid references public.documents(id);
alter table public.purchase_returns add column if not exists source_document_id uuid references public.documents(id);
create unique index if not exists sales_returns_source_document_key on public.sales_returns(source_document_id);
create unique index if not exists purchase_returns_source_document_key on public.purchase_returns(source_document_id);

alter table public.sales_returns alter column sales_invoice_document_id drop not null;
alter table public.sales_return_lines alter column sales_invoice_allocation_id drop not null;
alter table public.purchase_returns alter column purchase_invoice_document_id drop not null;
alter table public.purchase_return_lines alter column purchase_invoice_allocation_id drop not null;
