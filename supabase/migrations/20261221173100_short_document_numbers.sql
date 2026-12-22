-- Short, branch-scoped document numbers: PREFIX-0001 (SA-0001, PU-0001...).
-- A counter row is advanced atomically per organization/branch/prefix so two
-- users creating documents at the same time cannot receive the same number.

create table if not exists public.document_number_sequences (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  prefix text not null check (prefix ~ '^[A-Z]{2,3}$'),
  last_value bigint not null default 0 check (last_value >= 0),
  primary key (organization_id, branch_id, prefix)
);

alter table public.document_number_sequences enable row level security;
revoke all on public.document_number_sequences from anon, authenticated;

create or replace function public.next_document_number(
  p_prefix text,
  p_organization_id uuid,
  p_branch_id uuid
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_prefix text := upper(trim(p_prefix));
  v_next bigint;
begin
  if v_prefix !~ '^[A-Z]{2,3}$' then
    raise exception 'Document prefix must be 2 or 3 Latin letters' using errcode = '22023';
  end if;
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.branches b
    join public.user_branch_access uba on uba.branch_id = b.id
    where b.id = p_branch_id
      and b.organization_id = p_organization_id
      and uba.user_id = auth.uid()
  ) then
    raise exception 'Not allowed to number documents in this branch' using errcode = '42501';
  end if;

  insert into public.document_number_sequences(organization_id, branch_id, prefix, last_value)
  values (p_organization_id, p_branch_id, v_prefix, 1)
  on conflict (organization_id, branch_id, prefix)
  do update set last_value = public.document_number_sequences.last_value + 1
  returning last_value into v_next;

  return v_prefix || '-' || lpad(v_next::text, 4, '0');
end;
$$;

revoke all on function public.next_document_number(text, uuid, uuid) from public, anon;
grant execute on function public.next_document_number(text, uuid, uuid) to authenticated;
