-- Keep the privileged staging implementation outside the exposed Data API schema.
alter function public.stage_manager_csv_batch(uuid,text,text,integer,integer,integer,date,date)
  set schema private;
alter function public.stage_manager_csv_rows(uuid,uuid,jsonb)
  set schema private;

revoke all on function private.stage_manager_csv_batch(uuid,text,text,integer,integer,integer,date,date) from public, anon;
revoke all on function private.stage_manager_csv_rows(uuid,uuid,jsonb) from public, anon;
grant execute on function private.stage_manager_csv_batch(uuid,text,text,integer,integer,integer,date,date) to authenticated;
grant execute on function private.stage_manager_csv_rows(uuid,uuid,jsonb) to authenticated;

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
language sql
security invoker
set search_path = public, private, pg_temp
as $$
  select private.stage_manager_csv_batch(
    p_branch_id,p_source_filename,p_source_sha256,p_source_row_count,
    p_source_column_count,p_transaction_group_count,p_date_from,p_date_to
  );
$$;

create or replace function public.stage_manager_csv_rows(
  p_branch_id uuid,
  p_batch_id uuid,
  p_rows jsonb
) returns integer
language sql
security invoker
set search_path = public, private, pg_temp
as $$
  select private.stage_manager_csv_rows(p_branch_id,p_batch_id,p_rows);
$$;

revoke all on function public.stage_manager_csv_batch(uuid,text,text,integer,integer,integer,date,date) from public, anon;
revoke all on function public.stage_manager_csv_rows(uuid,uuid,jsonb) from public, anon;
grant execute on function public.stage_manager_csv_batch(uuid,text,text,integer,integer,integer,date,date) to authenticated;
grant execute on function public.stage_manager_csv_rows(uuid,uuid,jsonb) to authenticated;
