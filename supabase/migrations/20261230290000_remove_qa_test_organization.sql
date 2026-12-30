-- The QA organization and its QA branch are test fixtures: they came into
-- Production with the Test clone and stayed on Test, where they only add a
-- second organization to the branch selector. Remove both, but never silently:
-- the guard counts every public table that carries organization_id/branch_id and
-- raises if the QA organization holds a single business row.

do $$
declare
  v_org uuid;
  v_branch uuid;
  v_row record;
  v_count bigint;
  v_total bigint := 0;
  v_detail text := '';
begin
  select id into v_org from public.organizations where code = 'QAAUDITT';
  if v_org is null then
    return;
  end if;

  select id into v_branch from public.branches where organization_id = v_org and code = 'QA';

  for v_row in
    select c.table_name, array_agg(c.column_name) as cols
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema
     and t.table_name = c.table_name
     and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public'
      and c.column_name in ('organization_id', 'branch_id')
      and c.table_name not in ('branches', 'cash_boxes', 'warehouses', 'product_types',
                               'financial_periods', 'chart_of_accounts', 'user_branch_access')
    group by c.table_name
  loop
    execute format(
      'select count(*) from public.%I where %s',
      v_row.table_name,
      concat_ws(' or ',
        case when 'organization_id' = any(v_row.cols) then 'organization_id = $1' end,
        case when 'branch_id' = any(v_row.cols) then 'branch_id = $2' end)
    ) into v_count using v_org, v_branch;

    if v_count > 0 then
      v_total := v_total + v_count;
      v_detail := v_detail || format('%s=%s ', v_row.table_name, v_count);
    end if;
  end loop;

  if v_total > 0 then
    raise exception 'QA test organization still holds % business rows (%); refusing to delete it',
      v_total, btrim(v_detail);
  end if;

  delete from public.user_branch_access where branch_id = v_branch;
  delete from public.cash_boxes where branch_id = v_branch;
  delete from public.warehouses where branch_id = v_branch;
  delete from public.product_types where organization_id = v_org;
  delete from public.financial_periods where organization_id = v_org;
  delete from public.chart_of_accounts where organization_id = v_org;
  delete from public.branches where id = v_branch;
  delete from public.organizations where id = v_org;
end;
$$;
