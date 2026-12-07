-- Authenticated, branch-scoped intake for the Manager CSV export.
-- This only stages source rows; it never creates or posts operational ERP documents.
create or replace function public.stage_manager_csv_batch(
  p_branch_id uuid,
  p_source_filename text,
  p_source_sha256 text,
  p_source_row_count integer,
  p_source_column_count integer,
  p_transaction_group_count integer,
  p_date_from date default null,
  p_date_to date default null
) returns uuid
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_batch_id uuid;
  v_org uuid;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not private.has_permission('settings.manage', p_branch_id) then
    raise exception 'You do not have permission to stage Manager source data for this branch' using errcode = '42501';
  end if;
  if p_source_filename is null or length(trim(p_source_filename)) = 0
     or length(p_source_filename) > 255
     or p_source_sha256 !~ '^[0-9a-f]{64}$'
     or p_source_row_count < 1 or p_source_row_count > 100000
     or p_source_column_count < 1 or p_source_column_count > 100
     or p_transaction_group_count < 0 then
    raise exception 'Invalid Manager CSV batch metadata' using errcode = '22023';
  end if;
  select organization_id into v_org from public.branches
  where id = p_branch_id and is_active;
  if v_org is null then
    raise exception 'Active target branch was not found' using errcode = '22023';
  end if;

  select id into v_batch_id from private.manager_import_batches
  where source_sha256 = p_source_sha256 for update;
  if found then
    if not exists (
      select 1 from private.manager_import_batches
      where id = v_batch_id and source_format = 'manager-csv'
        and source_row_count = p_source_row_count
        and parse_notes->>'target_branch_id' = p_branch_id::text
    ) then
      raise exception 'This source file hash is already registered for a different import' using errcode = '23505';
    end if;
    return v_batch_id;
  end if;

  insert into private.manager_import_batches(
    source_filename, source_sha256, sheet_name, source_format, payload_encoding,
    source_row_count, source_column_count, transaction_group_count,
    date_from, date_to, base_currency, imported_by, parse_status, parse_notes
  ) values (
    trim(p_source_filename), p_source_sha256, 'CSV', 'manager-csv', 'utf-8',
    p_source_row_count, p_source_column_count, p_transaction_group_count,
    p_date_from, p_date_to, 'EGP', v_user, 'staging',
    jsonb_build_object('target_branch_id', p_branch_id, 'organization_id', v_org,
      'intake_version', 1, 'native_documents_created', 0, 'posted_documents_created', 0)
  ) returning id into v_batch_id;
  return v_batch_id;
end;
$$;

create or replace function public.stage_manager_csv_rows(
  p_branch_id uuid,
  p_batch_id uuid,
  p_rows jsonb
) returns integer
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_row jsonb;
  v_row_number integer;
  v_inserted integer := 0;
  v_existing jsonb;
  v_type text;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not private.has_permission('settings.manage', p_branch_id) then
    raise exception 'You do not have permission to stage Manager source data for this branch' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) < 1
     or jsonb_array_length(p_rows) > 250 then
    raise exception 'Each upload chunk must contain between 1 and 250 rows' using errcode = '22023';
  end if;
  perform 1 from private.manager_import_batches
  where id = p_batch_id and source_format = 'manager-csv'
    and parse_notes->>'target_branch_id' = p_branch_id::text
  for update;
  if not found then
    raise exception 'Manager CSV batch does not exist for this branch' using errcode = 'P0002';
  end if;

  for v_row in select value from jsonb_array_elements(p_rows)
  loop
    v_row_number := nullif(v_row->>'source_row_number','')::integer;
    v_type := v_row->>'document_type';
    if v_row_number is null or v_row_number < 2
       or v_type not in ('sales_invoice','receipt','payment','purchase_invoice','journal_entry',
         'production_order','cash_transfer','sales_credit_note','purchase_debit_note',
         'inventory_write_off','opening_balance','unclassified')
       or jsonb_typeof(v_row->'raw_cells') <> 'object' then
      raise exception 'Invalid source row payload' using errcode = '22023';
    end if;

    select raw_cells into v_existing from private.manager_import_source_rows
    where batch_id = p_batch_id and source_row_number = v_row_number;
    if found then
      if v_existing <> v_row->'raw_cells' then
        raise exception 'Source row % conflicts with an existing staged row', v_row_number using errcode = '23505';
      end if;
    else
      insert into private.manager_import_source_rows(
        batch_id, source_row_number, document_type, document_subtype,
        document_number_hint, raw_cells
      ) values (
        p_batch_id, v_row_number, v_type, 'manager-csv-row',
        nullif(v_row->>'document_number_hint',''), v_row->'raw_cells'
      );
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  update private.manager_import_batches
  set parse_status = case
      when (select count(*) from private.manager_import_source_rows where batch_id = p_batch_id) = source_row_count
      then 'staged' else 'staging' end,
      parse_notes = parse_notes || jsonb_build_object(
        'staged_row_count', (select count(*) from private.manager_import_source_rows where batch_id = p_batch_id),
        'last_chunk_uploaded_by', v_user
      )
  where id = p_batch_id;
  return v_inserted;
end;
$$;

revoke all on function public.stage_manager_csv_batch(uuid,text,text,integer,integer,integer,date,date) from public, anon;
revoke all on function public.stage_manager_csv_rows(uuid,uuid,jsonb) from public, anon;
grant execute on function public.stage_manager_csv_batch(uuid,text,text,integer,integer,integer,date,date) to authenticated;
grant execute on function public.stage_manager_csv_rows(uuid,uuid,jsonb) to authenticated;
