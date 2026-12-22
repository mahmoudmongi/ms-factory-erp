do $diag$
declare
  v_ids uuid[];
  r record;
  n bigint;
  msg text := '';
begin
  select array_agg(id) into v_ids
  from public.journals
  where journal_number in ('SI-JV-SI-QA-T08-1', 'PI-JV-PI-QA-T07-1');

  for r in
    select c.conrelid::regclass::text as tbl, a.attname as col
    from pg_constraint c
    join unnest(c.conkey) with ordinality k(attnum, ord) on true
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
    where c.contype = 'f' and c.confrelid = 'public.journals'::regclass
  loop
    execute format('select count(*) from %s where %I = any($1)', r.tbl, r.col) using v_ids into n;
    if n > 0 then
      msg := msg || r.tbl || '.' || r.col || '=' || n || '; ';
    end if;
  end loop;

  raise exception 'Journal references: %', coalesce(nullif(msg, ''), 'none');
end
$diag$;
