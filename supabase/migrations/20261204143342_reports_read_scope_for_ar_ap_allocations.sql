
drop policy if exists cash_documents_select on public.cash_documents;
create policy cash_documents_select on public.cash_documents for select to authenticated
using(private.has_any_permission(array['treasury.view','treasury.manage','reports.view'],branch_id));
drop policy if exists cash_document_allocations_select on public.cash_document_allocations;
create policy cash_document_allocations_select on public.cash_document_allocations for select to authenticated
using(exists(select 1 from public.cash_documents c where c.id=cash_document_allocations.cash_document_id and private.has_any_permission(array['treasury.view','treasury.manage','reports.view'],c.branch_id)));
