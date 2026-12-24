-- The one-step invoice functions write an English placeholder into
-- documents.notes when the caller passes no note. Imported and direct invoices
-- then show "Direct sales invoice" instead of the real business description.
-- Drop that placeholder at write time so a document either carries a real note
-- or none at all.
create or replace function private.normalize_document_notes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.notes is not null and btrim(new.notes) in (
    'Direct sales invoice',
    'Direct purchase invoice',
    'Direct sales invoice (draft, no stock effect)',
    'Direct purchase invoice (draft, no stock effect)'
  ) then
    new.notes := null;
  end if;
  return new;
end;
$$;

revoke all on function private.normalize_document_notes() from public, anon;

drop trigger if exists documents_normalize_notes on public.documents;
create trigger documents_normalize_notes
before insert or update of notes on public.documents
for each row execute function private.normalize_document_notes();
