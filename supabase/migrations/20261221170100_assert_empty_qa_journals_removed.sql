-- Guard for the owner-approved cleanup: these two zero-line QA journals
-- must not remain posted after 20261221170000. This is a no-op on a clean
-- database and fails loudly if the cleanup was skipped.

do $assert$
begin
  if exists (
    select 1
    from public.journals
    where journal_number in ('SI-JV-SI-QA-T08-1', 'PI-JV-PI-QA-T07-1')
      and status = 'posted'
      and not exists (select 1 from public.journal_lines l where l.journal_id = journals.id)
  ) then
    raise exception 'Empty posted QA journals still exist after cleanup';
  end if;
end
$assert$;
