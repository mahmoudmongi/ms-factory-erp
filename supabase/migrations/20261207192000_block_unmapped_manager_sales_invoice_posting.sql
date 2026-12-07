create or replace function private.guard_unmapped_manager_sales_invoice_posting()
returns trigger
language plpgsql
security definer
set search_path=''
as $function$
begin
  if new.document_type='sales_invoice'
     and old.status is distinct from new.status
     and new.status='posted'
     and exists (
       select 1
       from public.document_lines dl
       join public.products p on p.id=dl.product_id
       where dl.document_id=new.id
         and p.name_ar='بند مبيعات مستورد - الصنف يحتاج تخصيص'
     ) then
    raise exception 'Cannot post imported sales invoice while one or more lines still use the generic unmapped product. Reconcile source item names first.'
      using errcode='23514';
  end if;
  return new;
end;
$function$;

drop trigger if exists guard_unmapped_manager_sales_invoice_posting on public.documents;
create trigger guard_unmapped_manager_sales_invoice_posting
before update of status on public.documents
for each row
execute function private.guard_unmapped_manager_sales_invoice_posting();