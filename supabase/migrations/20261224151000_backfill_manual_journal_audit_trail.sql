-- Backfill the audit trail for the 2026-12-23 repair journals.
-- They were posted by repair scripts (created_by null, no audit row); their
-- amounts already match Manager, so only the trail is added: no journal,
-- no line and no balance is touched.
--
-- Idempotent: journals that already carry a journal.posted row are skipped.
-- On databases where these repair journals do not exist (Production, fresh
-- PGlite replay) the statement inserts nothing.

insert into public.audit_log(
  organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data
)
select j.organization_id,
       j.branch_id,
       null,
       'journal.posted',
       'journals',
       j.id,
       jsonb_build_object(
         'status', 'posted',
         'journal_number', j.journal_number,
         'journal_date', j.journal_date,
         'debit', coalesce(sum(l.debit), 0),
         'credit', coalesce(sum(l.credit), 0),
         'backfill', true,
         'note', 'Backfilled 2026-12-24: posted by a repair script without an audit row'
       )
from public.journals j
left join public.journal_lines l on l.journal_id = j.id
where j.status = 'posted'
  and j.journal_number in (
    'JV-PRET-MGR-20261224',
    'JV-PRET-MGR-20261224-FIX',
    'REV-JV-PRET-MGR-20261224',
    'REV-JV-PRET-MGR-20261224-FIX',
    'MGR-ADJ-ROUNDING-1310',
    'MGR-ADJ-ROUNDING-1310-REV'
  )
  and not exists (
    select 1
    from public.audit_log a
    where a.entity_type = 'journals'
      and a.entity_id = j.id
      and a.action = 'journal.posted'
  )
group by j.id, j.organization_id, j.branch_id, j.journal_number, j.journal_date;
