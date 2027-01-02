-- The subcontract flow flips a job to ready_to_receive as soon as the planned
-- quantities are dispatched, which used to lock the material plan at exactly the
-- moment the owner still corrects it (the factory reports the real consumption
-- after dispatch, before output is received). The lock therefore starts at the
-- first output receipt, matching the internal production order rule
-- (20270102120000): editable while draft / in_progress / ready_to_receive and
-- never once production_receipts exist.
do $migration$
declare
  v_definition text;
  v_old text := $old$  if v_job.status not in ('draft', 'in_progress') then
    raise exception 'Subcontract materials can only be edited while the job is draft or in progress' using errcode = '22023';
  end if;$old$;
  v_new text := $new$  if v_job.status not in ('draft', 'in_progress', 'ready_to_receive') then
    raise exception 'Subcontract materials can only be edited before the first output receipt' using errcode = '22023';
  end if;$new$;
begin
  select pg_catalog.pg_get_functiondef('private.edit_subcontract_job_materials_impl(uuid,jsonb,text)'::regprocedure)
  into v_definition;
  if strpos(v_definition, v_new) > 0 then
    return;
  end if;
  if strpos(v_definition, v_old) = 0 then
    raise exception 'Could not locate the subcontract material status guard';
  end if;
  execute replace(v_definition, v_old, v_new);
end;
$migration$;
