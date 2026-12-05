-- Default payment due dates for posted sales and purchase invoices.
alter table public.documents
  add column if not exists due_date date;

create index if not exists documents_due_date_branch_idx
  on public.documents(branch_id,due_date)
  where status='posted' and document_type in ('sales_invoice','purchase_invoice');

create or replace function private.set_invoice_due_date_default()
returns trigger
language plpgsql
set search_path=''
as $function$
begin
  if new.document_type in ('sales_invoice','purchase_invoice')
     and new.due_date is null
     and new.document_date is not null then
    new.due_date:=new.document_date+30;
  end if;
  return new;
end;
$function$;

drop trigger if exists documents_invoice_due_date_default on public.documents;
create trigger documents_invoice_due_date_default
before insert or update of document_type,document_date,due_date
on public.documents
for each row execute function private.set_invoice_due_date_default();

update public.documents
set due_date=document_date+30
where due_date is null
  and document_type in ('sales_invoice','purchase_invoice')
  and document_date is not null;
