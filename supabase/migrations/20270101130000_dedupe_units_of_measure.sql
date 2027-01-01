-- A second row named "قطعة" (code `piece`, 2 decimals) was added by hand next to the
-- seeded canonical row `PCS` (0 decimals), so the units screen listed the same unit twice.
-- Remove the duplicate and stop the same Arabic name from being entered twice.

begin;

do $$
declare
  v_dup constant text := 'piece';
  v_keep constant text := 'PCS';
  v_dup_name text;
  v_keep_name text;
  v_refs bigint;
  r record;
begin
  select name_ar into v_dup_name from public.units_of_measure where code = v_dup;
  if v_dup_name is null then
    return;
  end if;

  select name_ar into v_keep_name from public.units_of_measure where code = v_keep;
  if v_keep_name is null or lower(btrim(v_dup_name)) <> lower(btrim(v_keep_name)) then
    return;
  end if;

  -- Merging an in-use unit is a business decision, never a silent rewrite.
  for r in
    select c.table_name, c.column_name
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public'
      and (c.column_name like '%unit_code%' or c.column_name = 'base_unit')
      and c.table_name <> 'units_of_measure'
  loop
    execute format('select count(*) from public.%I where %I = $1', r.table_name, r.column_name)
      into v_refs using v_dup;
    if v_refs > 0 then
      raise exception 'Unit % is still referenced by %.% (% rows); merge those rows before removing it',
        v_dup, r.table_name, r.column_name, v_refs;
    end if;
  end loop;

  delete from public.units_of_measure where code = v_dup;
end $$;

create unique index if not exists units_of_measure_name_ar_key
  on public.units_of_measure (lower(btrim(name_ar)));

commit;
