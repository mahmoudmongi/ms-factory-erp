-- Security review 2026-12-26 (P1-2): posted journals were immutable only through
-- the RLS policy journals_update_draft, which service_role and every SECURITY
-- DEFINER function bypass. No function updates a posted journal today (only
-- cancel/update draft paths and post_journal_impl, all of which touch drafts),
-- so a hard guard costs nothing and makes the "posted is immutable, correct by
-- reversing entry" invariant structural instead of a coding convention.
--
-- Approved escape hatch: a transaction may set erp.allow_posted_edit = 'on'.
-- The only caller today is the audited permanent-deletion admin path.
begin;

create or replace function private.guard_posted_journal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('erp.allow_posted_edit', true), 'off') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' and old.status = 'posted' then
    raise exception 'Posted journals cannot be deleted; post a reversing journal instead'
      using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.status = 'posted' then
    raise exception 'Posted journals are immutable; post a reversing journal instead'
      using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;

drop trigger if exists journals_guard_posted on public.journals;
create trigger journals_guard_posted
  before update or delete on public.journals
  for each row execute function private.guard_posted_journal();

-- Line edits on a posted journal are a product feature: the audited
-- edit_posted_* RPCs require sales.post / purchases.post and reverse+repost the
-- effect. Blocking them here would break invoicing, wallet reclassification and
-- payroll settlement, so lines stay writable but every change to a posted
-- journal is recorded, which closes the "silent edit" gap.
create or replace function private.audit_posted_journal_line()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_org uuid;
  v_branch uuid;
  v_journal uuid;
begin
  v_journal := case when tg_op = 'DELETE' then old.journal_id else new.journal_id end;
  select j.status, j.organization_id, j.branch_id
    into v_status, v_org, v_branch
    from public.journals j
   where j.id = v_journal;
  if v_status is distinct from 'posted' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (
    v_org, v_branch, auth.uid(),
    'journal_line.' || lower(tg_op) || '.posted_journal', 'journal_lines',
    coalesce(new.id, old.id),
    case when tg_op = 'DELETE' then to_jsonb(old) end,
    case when tg_op = 'DELETE' then null else to_jsonb(new) end
  );
  return case when tg_op = 'DELETE' then old else new end;
end
$$;

drop trigger if exists journal_lines_audit_posted on public.journal_lines;
create trigger journal_lines_audit_posted
  after insert or update or delete on public.journal_lines
  for each row execute function private.audit_posted_journal_line();

-- Trigger functions need no EXECUTE grant, and new functions inherit PUBLIC
-- EXECUTE, which would make them anon-callable. Close that off.
revoke all on function private.guard_posted_journal() from public, anon, authenticated;
revoke all on function private.audit_posted_journal_line() from public, anon, authenticated;

-- Permanent deletion of a whole operation (audited admin action, permission
-- checked in the implementation) is the one path that removes posted journals.
create or replace function public.delete_operation_permanently(p_kind text, p_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform set_config('erp.allow_posted_edit', 'on', true);
  perform private.delete_operation_permanently_impl(p_kind, p_id);
  perform set_config('erp.allow_posted_edit', 'off', true);
end
$$;

commit;
