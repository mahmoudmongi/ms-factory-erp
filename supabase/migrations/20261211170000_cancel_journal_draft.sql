-- Cancel a draft journal. Until now there was no backend path to cancel a
-- journal draft (only create/update/post/reverse existed), so a wrong
-- draft could never be discarded except by posting it. This adds
-- public.cancel_journal_draft following the post_journal pattern:
-- draft-only, requires the same journal-create permission that manages
-- drafts, records an audit entry, and keeps the journal row as cancelled
-- (audit trail preserved; a cancelled journal can never be posted because
-- post_journal_impl only accepts status='draft').

create or replace function private.cancel_journal_draft_impl(p_journal_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public', 'private', 'pg_temp'
as $function$
declare
  v_journal public.journals%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  select * into v_journal from public.journals where id=p_journal_id for update;
  if not found then raise exception 'Journal not found' using errcode='P0002'; end if;

  if not private.has_permission('accounting.journal.create',v_journal.branch_id) then
    raise exception 'You do not have permission to cancel journal drafts' using errcode='42501';
  end if;

  if v_journal.status<>'draft' then
    raise exception 'Only draft journals can be cancelled' using errcode='22023';
  end if;

  if exists(select 1 from public.journals j where j.reversal_of=p_journal_id and j.status<>'cancelled') then
    raise exception 'This journal has a reversal that must be cancelled first' using errcode='23514';
  end if;

  update public.journals set status='cancelled' where id=p_journal_id;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_journal.organization_id,v_journal.branch_id,auth.uid(),'journal.draft_cancelled','journals',p_journal_id,
    jsonb_build_object('status','draft','journal_number',v_journal.journal_number),
    jsonb_build_object('status','cancelled','journal_number',v_journal.journal_number));
end;
$function$;

create or replace function public.cancel_journal_draft(p_journal_id uuid)
 returns void
 language sql
 set search_path to 'public', 'private', 'pg_temp'
as $function$
 select private.cancel_journal_draft_impl($1);
$function$;

grant execute on function public.cancel_journal_draft(uuid) to authenticated, service_role;
