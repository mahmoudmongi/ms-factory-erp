-- Returns carried no بيان of their own, so the return document, register and Excel
-- export showed an empty note even though the statement exists elsewhere:
--   * returns linked to an invoice -> the invoice's notes hold the statement
--   * returns imported from Manager (purchase returns, some sales returns) have no
--     invoice link but their journal description is the Manager document statement
-- Copy it into the return once. New returns prefill it from the invoice, and the
-- document falls back to the invoice statement when the return has no note.

update public.sales_returns r
set notes = btrim(d.notes)
from public.documents d
where d.id = r.sales_invoice_document_id
  and coalesce(btrim(r.notes), '') = ''
  and coalesce(btrim(d.notes), '') <> '';

update public.purchase_returns r
set notes = btrim(d.notes)
from public.documents d
where d.id = r.purchase_invoice_document_id
  and coalesce(btrim(r.notes), '') = ''
  and coalesce(btrim(d.notes), '') <> '';

update public.sales_returns r
set notes = btrim(j.description)
from public.journals j
where j.id = r.journal_id
  and coalesce(btrim(r.notes), '') = ''
  and coalesce(btrim(j.description), '') <> '';

update public.purchase_returns r
set notes = btrim(j.description)
from public.journals j
where j.id = r.journal_id
  and coalesce(btrim(r.notes), '') = ''
  and coalesce(btrim(j.description), '') <> '';
