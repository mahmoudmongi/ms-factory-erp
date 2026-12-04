drop policy if exists documents_select on public.documents;
create policy documents_select on public.documents for select to authenticated using(
 private.has_any_permission(array['sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.receive','accounting.view'],branch_id)
);
drop policy if exists document_lines_select on public.document_lines;
create policy document_lines_select on public.document_lines for select to authenticated using(
 exists(select 1 from public.documents d where d.id=document_id
  and private.has_any_permission(array['sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.receive','accounting.view'],d.branch_id))
);
