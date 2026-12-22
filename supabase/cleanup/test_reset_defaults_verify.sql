-- Post-reset verification: business data is gone and built-in defaults exist.
do $$
declare
  t text;
  n bigint;
  business_tables text[] := array[
    'products','product_variants','product_units','boms','bom_lines','parties',
    'cost_centers','hr_employees','hr_departments','hr_positions','hr_shifts',
    'hr_attendance_penalty_policies','bank_accounts','cash_boxes','wallet_accounts',
    'custom_field_definitions','exchange_rates'
  ];
begin
  foreach t in array business_tables loop
    execute format('select count(*) from public.%I', t) into n;
    if n <> 0 then
      raise exception 'Reset incomplete: public.% has % rows', t, n;
    end if;
  end loop;

  select count(*) into n from public.organizations;
  if n = 0 then raise exception 'Reset removed organizations'; end if;
  select count(*) into n from public.branches;
  if n = 0 then raise exception 'Reset removed branches'; end if;
  select count(*) into n from public.profiles;
  if n = 0 then raise exception 'Reset removed profiles'; end if;
  select count(*) into n from public.chart_of_accounts;
  if n = 0 then raise exception 'Reset removed chart of accounts'; end if;
  select count(*) into n from public.currencies;
  if n < 3 then raise exception 'Default currencies missing: %', n; end if;
  select count(*) into n from public.units_of_measure;
  if n < 9 then raise exception 'Default units missing: %', n; end if;
  select count(*) into n from public.warehouses where code in ('RAW','WIP','FG','PUR','SCR','SUB');
  if n < 6 then raise exception 'Default warehouses missing: %', n; end if;
  select count(*) into n from public.product_types where is_system;
  if n < 5 then raise exception 'Default product types missing: %', n; end if;
  select count(*) into n from public.quality_defect_codes;
  if n < 9 then raise exception 'Default quality codes missing: %', n; end if;

  raise notice 'Reset verified: business data cleared; default reference data present.';
end $$;
