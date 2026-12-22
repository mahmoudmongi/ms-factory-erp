-- Owner-approved cleanup: remove two zero-line posted QA journals.
-- They have no journal lines and no source document, so they carry no
-- financial effect. The delete is idempotent and audited.

do $cleanup$
declare
  v_journal public.journals%rowtype;
  v_deleted integer := 0;
begin
  for v_journal in
    select j.*
    from public.journals j
    where j.journal_number in ('SI-JV-SI-QA-T08-1', 'PI-JV-PI-QA-T07-1')
      and j.status = 'posted'
      and not exists (select 1 from public.journal_lines l where l.journal_id = j.id)
      and not exists (select 1 from public.cash_documents c where c.journal_id = j.id)
  loop
    begin
    insert into public.audit_log(
      organization_id, branch_id, actor_id, action, entity_type, entity_id,
      before_data, after_data
    ) values (
      v_journal.organization_id,
      v_journal.branch_id,
      null,
      'journal.empty_posted_deleted',
      'journals',
      v_journal.id,
      jsonb_build_object(
        'journal_number', v_journal.journal_number,
        'journal_date', v_journal.journal_date,
        'status', v_journal.status,
        'description', v_journal.description
      ),
      jsonb_build_object(
        'deleted', true,
        'reason', 'Owner-approved cleanup of a posted journal with no lines and no source document'
      )
    );
    delete from public.journals where id = v_journal.id;
    v_deleted := v_deleted + 1;
    exception when foreign_key_violation then
      raise notice 'Skipped journal % because another row still references it', v_journal.journal_number;
    end;
  end loop;
  raise notice 'Deleted % empty posted QA journals', v_deleted;
end
$cleanup$;
