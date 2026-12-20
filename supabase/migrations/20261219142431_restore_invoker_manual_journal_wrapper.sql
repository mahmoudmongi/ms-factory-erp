-- The manual-journal direction migration updated the legacy public RPC
-- as SECURITY DEFINER. Restore the reviewed invoker-wrapper boundary.
begin;

alter function private.create_journal_draft_impl(uuid,uuid,text,date,text,jsonb)
  set search_path = '';

create or replace function public.create_journal_draft(
  p_organization_id uuid,
  p_branch_id uuid,
  p_journal_number text,
  p_journal_date date,
  p_description text,
  p_lines jsonb
) returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select private.create_manual_journal_draft_impl(
    p_organization_id,p_branch_id,p_journal_number,p_journal_date,p_description,p_lines
  );
$function$;

revoke all on function public.create_journal_draft(uuid,uuid,text,date,text,jsonb)
  from public, anon, service_role;
grant execute on function public.create_journal_draft(uuid,uuid,text,date,text,jsonb)
  to authenticated;

commit;
