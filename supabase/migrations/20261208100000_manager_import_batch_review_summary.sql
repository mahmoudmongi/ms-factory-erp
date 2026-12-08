create or replace function private.list_manager_import_batches_impl(p_branch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if not private.has_permission('settings.company.manage',p_branch_id) then
    raise exception 'Settings management permission is required' using errcode='42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',b.id,
      'source_filename',b.source_filename,
      'source_format',b.source_format,
      'source_row_count',b.source_row_count,
      'transaction_group_count',b.transaction_group_count,
      'date_from',b.date_from,
      'date_to',b.date_to,
      'parse_status',b.parse_status,
      'imported_at',b.imported_at
    ) order by b.imported_at desc)
    from private.manager_import_batches b
    where b.imported_by=auth.uid()
  ),'[]'::jsonb);
end;
$function$;

create or replace function private.get_manager_import_batch_review_summary_impl(p_batch_id uuid,p_branch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_batch record;
  v_document_types jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if not private.has_permission('settings.company.manage',p_branch_id) then
    raise exception 'Settings management permission is required' using errcode='42501';
  end if;

  select * into v_batch
  from private.manager_import_batches b
  where b.id=p_batch_id and b.imported_by=auth.uid();

  if not found then
    raise exception 'Import batch not found or not accessible' using errcode='P0002';
  end if;

  with row_stats as (
    select
      r.document_type,
      count(*)::integer as staged_rows,
      count(*) filter(where r.imported_entity_id is not null)::integer as linked_rows,
      count(*) filter(where r.document_number_hint is null)::integer as unreferenced_rows,
      count(distinct r.document_number_hint) filter(where r.document_number_hint is not null)::integer as row_groups,
      array_agg(distinct r.document_subtype) filter(where r.document_subtype is not null) as subtypes
    from private.manager_import_source_rows r
    where r.batch_id=p_batch_id
    group by r.document_type
  ),
  control_stats as (
    select
      c.document_type,
      sum(c.transaction_count)::integer as transaction_count,
      sum(c.source_row_count)::integer as source_rows,
      sum(c.debit_total)::numeric as debit_total,
      sum(c.credit_total)::numeric as credit_total,
      sum(c.unmarked_detail_rows)::integer as unmarked_detail_rows,
      array_agg(distinct c.document_subtype) filter(where c.document_subtype is not null) as subtypes
    from private.manager_import_control_totals c
    where c.batch_id=p_batch_id
    group by c.document_type
  ),
  combined as (
    select
      coalesce(r.document_type,c.document_type) as document_type,
      coalesce(c.source_rows,r.staged_rows,0) as source_rows,
      coalesce(r.staged_rows,0) as staged_rows,
      coalesce(r.linked_rows,0) as linked_rows,
      coalesce(c.transaction_count,r.row_groups,0) as transaction_count,
      coalesce(r.unreferenced_rows,0) as unreferenced_rows,
      c.debit_total,
      c.credit_total,
      coalesce(c.unmarked_detail_rows,0) as unmarked_detail_rows,
      coalesce(c.subtypes,r.subtypes,'{}'::text[]) as subtypes,
      (c.document_type is not null) as has_control_totals
    from row_stats r
    full join control_stats c using(document_type)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'document_type',x.document_type,
    'source_rows',x.source_rows,
    'staged_rows',x.staged_rows,
    'linked_rows',x.linked_rows,
    'pending_rows',greatest(x.source_rows-x.linked_rows,0),
    'transaction_count',x.transaction_count,
    'unreferenced_rows',x.unreferenced_rows,
    'debit_total',x.debit_total,
    'credit_total',x.credit_total,
    'unmarked_detail_rows',x.unmarked_detail_rows,
    'has_control_totals',x.has_control_totals,
    'balanced',case when x.has_control_totals then abs(coalesce(x.debit_total,0)-coalesce(x.credit_total,0))<=0.01 and x.unmarked_detail_rows=0 else null end,
    'subtypes',to_jsonb(x.subtypes)
  ) order by x.document_type),'[]'::jsonb)
  into v_document_types
  from combined x;

  return jsonb_build_object(
    'batch',jsonb_build_object(
      'id',v_batch.id,
      'source_filename',v_batch.source_filename,
      'source_format',v_batch.source_format,
      'source_row_count',v_batch.source_row_count,
      'source_column_count',v_batch.source_column_count,
      'transaction_group_count',v_batch.transaction_group_count,
      'date_from',v_batch.date_from,
      'date_to',v_batch.date_to,
      'parse_status',v_batch.parse_status,
      'imported_at',v_batch.imported_at
    ),
    'document_types',v_document_types
  );
end;
$function$;

create or replace function public.list_manager_import_batches(p_branch_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $function$
  select private.list_manager_import_batches_impl(p_branch_id);
$function$;

create or replace function public.get_manager_import_batch_review_summary(p_batch_id uuid,p_branch_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $function$
  select private.get_manager_import_batch_review_summary_impl(p_batch_id,p_branch_id);
$function$;

revoke all on function private.list_manager_import_batches_impl(uuid) from public,anon;
revoke all on function private.get_manager_import_batch_review_summary_impl(uuid,uuid) from public,anon;
grant execute on function private.list_manager_import_batches_impl(uuid) to authenticated;
grant execute on function private.get_manager_import_batch_review_summary_impl(uuid,uuid) to authenticated;
revoke all on function public.list_manager_import_batches(uuid) from public,anon;
revoke all on function public.get_manager_import_batch_review_summary(uuid,uuid) from public,anon;
grant execute on function public.list_manager_import_batches(uuid) to authenticated;
grant execute on function public.get_manager_import_batch_review_summary(uuid,uuid) to authenticated;
