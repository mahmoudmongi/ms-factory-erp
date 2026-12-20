-- Bring Test up to Production's journal-line invariant: every line must
-- carry a positive debit OR a positive credit, never zero/zero or both sides.
-- Production already has the stronger equivalent constraint; this is a no-op
-- there. Test had only the weaker "not both positive" constraint.
begin;

do $migration$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint c
    where c.conrelid='public.journal_lines'::regclass
      and c.contype='c'
      and pg_catalog.pg_get_constraintdef(c.oid) ~*
        'debit > \\(0\\)::numeric.*credit = \\(0\\)::numeric.*credit > \\(0\\)::numeric.*debit = \\(0\\)::numeric'
  ) then
    alter table public.journal_lines
      add constraint journal_lines_exactly_one_side_positive
      check (
        (debit > 0 and credit = 0)
        or
        (credit > 0 and debit = 0)
      ) not valid;
    alter table public.journal_lines
      validate constraint journal_lines_exactly_one_side_positive;
  end if;
end;
$migration$;

commit;
