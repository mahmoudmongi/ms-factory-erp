-- Five imported receipts were linked to the journal of a different voucher:
-- 314 shared the 60,530 journal of receipt 280, and 328/329/330/333 formed a
-- four-way rotation. The statement therefore showed the journal date and
-- description under the wrong voucher number, and the running balance jumped.
-- The Manager receipts file matches each voucher to a journal by date, amount
-- and party; this restores that link. Updates are guarded by the old journal so
-- re-running on a clean or already-fixed database is a no-op.
update public.cash_documents cd
set journal_id = new_j.id
from public.journals new_j
where cd.document_number = '314'
  and cd.document_date = date '2026-05-22'
  and cd.amount = 31250
  and new_j.organization_id = cd.organization_id
  and new_j.journal_number = 'MGR-RV-00295'
  and cd.journal_id = (
    select old_j.id from public.journals old_j
    where old_j.organization_id = cd.organization_id
      and old_j.journal_number = 'MGR-RV-00397'
    limit 1
  );

update public.cash_documents cd
set journal_id = new_j.id
from public.journals new_j
where cd.document_number = '328'
  and cd.document_date = date '2026-08-15'
  and cd.amount = 28000
  and new_j.organization_id = cd.organization_id
  and new_j.journal_number = 'MGR-RV-00233'
  and cd.journal_id = (
    select old_j.id from public.journals old_j
    where old_j.organization_id = cd.organization_id
      and old_j.journal_number = 'MGR-RV-00234'
    limit 1
  );

update public.cash_documents cd
set journal_id = new_j.id
from public.journals new_j
where cd.document_number = '329'
  and cd.document_date = date '2026-08-15'
  and cd.amount = 8500
  and new_j.organization_id = cd.organization_id
  and new_j.journal_number = 'MGR-RV-00234'
  and cd.journal_id = (
    select old_j.id from public.journals old_j
    where old_j.organization_id = cd.organization_id
      and old_j.journal_number = 'MGR-RV-00219'
    limit 1
  );

update public.cash_documents cd
set journal_id = new_j.id
from public.journals new_j
where cd.document_number = '330'
  and cd.document_date = date '2026-08-26'
  and cd.amount = 18800
  and new_j.organization_id = cd.organization_id
  and new_j.journal_number = 'MGR-RV-00226'
  and cd.journal_id = (
    select old_j.id from public.journals old_j
    where old_j.organization_id = cd.organization_id
      and old_j.journal_number = 'MGR-RV-00233'
    limit 1
  );

update public.cash_documents cd
set journal_id = new_j.id
from public.journals new_j
where cd.document_number = '333'
  and cd.document_date = date '2026-09-06'
  and cd.amount = 9960
  and new_j.organization_id = cd.organization_id
  and new_j.journal_number = 'MGR-RV-00219'
  and cd.journal_id = (
    select old_j.id from public.journals old_j
    where old_j.organization_id = cd.organization_id
      and old_j.journal_number = 'MGR-RV-00226'
    limit 1
  );
