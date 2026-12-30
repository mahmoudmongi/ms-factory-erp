-- Links invoices to their journals and journals to their source document,
-- so stock movements, invoices and the ledger can be traversed both ways.
alter table public.documents add column if not exists journal_id uuid references public.journals(id);
alter table public.journals add column if not exists source_type text;
alter table public.journals add column if not exists source_id uuid;

create index if not exists documents_journal_id_idx on public.documents(journal_id);
create index if not exists journals_source_idx on public.journals(source_type, source_id);
