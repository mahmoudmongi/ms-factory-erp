-- Allow editing and deleting subcontract job cost lines from the job details screen.
-- Posted cost lines (journal_id is not null) are protected: reverse them through the
-- accounting flow first, then edit/delete the cost line.

create or replace function private.refresh_subcontract_job_labor_cost(p_job_id uuid)
returns void
language sql
security definer
set search_path to 'public','private','pg_temp'
as $function$
  update public.subcontract_jobs j
     set labor_cost = coalesce((
           select sum(c.amount) from public.subcontract_job_costs c where c.subcontract_job_id = j.id
         ), 0)
   where j.id = p_job_id;
$function$;

create or replace function private.edit_subcontract_job_cost_impl(
  p_cost_id uuid,
  p_cost_type text,
  p_description text,
  p_amount numeric,
  p_currency_code text,
  p_exchange_rate numeric,
  p_cost_date date,
  p_reason text
) returns void
language plpgsql
security definer
set search_path to 'public','private','pg_temp'
as $function$
declare
  v_cost public.subcontract_job_costs%rowtype;
  v_job public.subcontract_jobs%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'A reason is required to edit a subcontract job cost' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Cost amount must be greater than zero' using errcode = '22023';
  end if;

  select * into v_cost from public.subcontract_job_costs where id = p_cost_id for update;
  if not found then raise exception 'Subcontract job cost not found' using errcode = 'P0002'; end if;

  select * into v_job from public.subcontract_jobs where id = v_cost.subcontract_job_id;
  if not private.has_permission('production.manage', v_job.branch_id) then
    raise exception 'You do not have permission to edit subcontract job costs' using errcode = '42501';
  end if;
  if v_cost.journal_id is not null then
    raise exception 'This cost is posted to the ledger; reverse its journal first' using errcode = '22023';
  end if;

  update public.subcontract_job_costs
     set cost_type = coalesce(nullif(trim(p_cost_type), ''), cost_type),
         description = coalesce(nullif(trim(p_description), ''), description),
         amount = p_amount,
         currency_code = coalesce(nullif(trim(p_currency_code), ''), currency_code),
         exchange_rate = coalesce(p_exchange_rate, exchange_rate),
         cost_date = coalesce(p_cost_date, cost_date)
   where id = p_cost_id;

  perform private.refresh_subcontract_job_labor_cost(v_cost.subcontract_job_id);

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_job.organization_id, v_job.branch_id, auth.uid(),
    'subcontract_job_cost.edited', 'subcontract_job_costs', p_cost_id,
    jsonb_build_object('cost_type', v_cost.cost_type, 'description', v_cost.description,
                       'amount', v_cost.amount, 'currency_code', v_cost.currency_code,
                       'exchange_rate', v_cost.exchange_rate, 'cost_date', v_cost.cost_date),
    jsonb_build_object('cost_type', p_cost_type, 'description', p_description,
                       'amount', p_amount, 'currency_code', p_currency_code,
                       'exchange_rate', p_exchange_rate, 'cost_date', p_cost_date,
                       'reason', trim(p_reason)));
end;
$function$;

create or replace function private.delete_subcontract_job_cost_impl(
  p_cost_id uuid,
  p_reason text
) returns void
language plpgsql
security definer
set search_path to 'public','private','pg_temp'
as $function$
declare
  v_cost public.subcontract_job_costs%rowtype;
  v_job public.subcontract_jobs%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'A reason is required to delete a subcontract job cost' using errcode = '22023';
  end if;

  select * into v_cost from public.subcontract_job_costs where id = p_cost_id for update;
  if not found then raise exception 'Subcontract job cost not found' using errcode = 'P0002'; end if;

  select * into v_job from public.subcontract_jobs where id = v_cost.subcontract_job_id;
  if not private.has_permission('production.manage', v_job.branch_id) then
    raise exception 'You do not have permission to delete subcontract job costs' using errcode = '42501';
  end if;
  if v_cost.journal_id is not null then
    raise exception 'This cost is posted to the ledger; reverse its journal first' using errcode = '22023';
  end if;

  delete from public.subcontract_job_costs where id = p_cost_id;
  perform private.refresh_subcontract_job_labor_cost(v_cost.subcontract_job_id);

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_job.organization_id, v_job.branch_id, auth.uid(),
    'subcontract_job_cost.deleted', 'subcontract_job_costs', p_cost_id,
    jsonb_build_object('cost_type', v_cost.cost_type, 'description', v_cost.description,
                       'amount', v_cost.amount, 'cost_date', v_cost.cost_date),
    jsonb_build_object('reason', trim(p_reason)));
end;
$function$;

create or replace function public.edit_subcontract_job_cost(
  p_cost_id uuid,
  p_cost_type text,
  p_description text,
  p_amount numeric,
  p_currency_code text,
  p_exchange_rate numeric,
  p_cost_date date,
  p_reason text
) returns void
language sql security invoker set search_path = ''
as $function$
  select private.edit_subcontract_job_cost_impl($1,$2,$3,$4,$5,$6,$7,$8);
$function$;

create or replace function public.delete_subcontract_job_cost(p_cost_id uuid, p_reason text)
returns void
language sql security invoker set search_path = ''
as $function$
  select private.delete_subcontract_job_cost_impl($1,$2);
$function$;

revoke all on function private.refresh_subcontract_job_labor_cost(uuid) from public, anon;
revoke all on function private.edit_subcontract_job_cost_impl(uuid,text,text,numeric,text,numeric,date,text) from public, anon;
revoke all on function private.delete_subcontract_job_cost_impl(uuid,text) from public, anon;
revoke all on function public.edit_subcontract_job_cost(uuid,text,text,numeric,text,numeric,date,text) from public, anon;
revoke all on function public.delete_subcontract_job_cost(uuid,text) from public, anon;

grant execute on function private.edit_subcontract_job_cost_impl(uuid,text,text,numeric,text,numeric,date,text) to authenticated, service_role;
grant execute on function private.delete_subcontract_job_cost_impl(uuid,text) to authenticated, service_role;
grant execute on function public.edit_subcontract_job_cost(uuid,text,text,numeric,text,numeric,date,text) to authenticated, service_role;
grant execute on function public.delete_subcontract_job_cost(uuid,text) to authenticated, service_role;
