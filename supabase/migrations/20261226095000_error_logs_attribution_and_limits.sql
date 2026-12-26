-- Security review 2026-12-26 (P3-1): the insert policy accepts a null user_id so a
-- failure that happens before the scope resolves (login, session refresh) can still
-- be recorded. That also let a client write an anonymous row. The trigger attributes
-- every client insert to the caller without breaking those early failures, and the
-- size limits stop a single row from being used as storage.
begin;

create or replace function private.error_logs_attribute_actor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.user_id is null then
    new.user_id := auth.uid();
  end if;
  return new;
end $$;

revoke all on function private.error_logs_attribute_actor() from public, anon, authenticated;

drop trigger if exists error_logs_attribute_actor on public.error_logs;
create trigger error_logs_attribute_actor
  before insert on public.error_logs
  for each row execute function private.error_logs_attribute_actor();

alter table public.error_logs
  add constraint error_logs_message_length check (length(message) <= 4000) not valid,
  add constraint error_logs_stack_length check (stack is null or length(stack) <= 20000) not valid,
  add constraint error_logs_context_length check (context is null or length(context::text) <= 20000) not valid;

alter table public.error_logs validate constraint error_logs_message_length;
alter table public.error_logs validate constraint error_logs_stack_length;
alter table public.error_logs validate constraint error_logs_context_length;

commit;
