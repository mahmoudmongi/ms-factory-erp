-- Persist company identity fields and allow authorized currency creation.
-- Existing organization data is preserved; new fields are optional.
alter table public.organizations
  add column if not exists tax_number text,
  add column if not exists address text;

drop policy if exists currencies_insert on public.currencies;
create policy currencies_insert on public.currencies
  for insert to authenticated
  with check (private.has_permission('settings.manage'));

comment on column public.organizations.tax_number is
  'Optional legal/tax registration number for the organization.';
comment on column public.organizations.address is
  'Optional registered address for the organization.';

-- Create a branch and grant the creating administrator access atomically.
create or replace function private.create_branch(
  p_organization_id uuid,
  p_code text,
  p_name_ar text,
  p_name_en text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch_id uuid;
begin
  if auth.uid() is null
     or not private.has_org_permission(array['settings.manage']::text[], p_organization_id) then
    raise exception 'Not authorized to manage branches for this organization';
  end if;

  if nullif(btrim(p_code), '') is null
     or nullif(btrim(p_name_ar), '') is null
     or nullif(btrim(p_name_en), '') is null then
    raise exception 'Branch code and names are required';
  end if;

  insert into public.branches (organization_id, code, name_ar, name_en)
  values (p_organization_id, upper(btrim(p_code)), btrim(p_name_ar), btrim(p_name_en))
  returning id into v_branch_id;

  insert into public.user_branch_access (user_id, branch_id)
  values (auth.uid(), v_branch_id)
  on conflict (user_id, branch_id) do nothing;

  insert into public.audit_log (organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data)
  values (
    p_organization_id, v_branch_id, auth.uid(), 'create', 'branch', v_branch_id,
    jsonb_build_object('code', upper(btrim(p_code)), 'name_ar', btrim(p_name_ar), 'name_en', btrim(p_name_en))
  );

  return v_branch_id;
end;
$$;

revoke all on function private.create_branch(uuid, text, text, text) from public, anon;
grant execute on function private.create_branch(uuid, text, text, text) to authenticated;

create or replace function public.create_branch(
  p_organization_id uuid,
  p_code text,
  p_name_ar text,
  p_name_en text
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select private.create_branch(p_organization_id, p_code, p_name_ar, p_name_en);
$$;

revoke all on function public.create_branch(uuid, text, text, text) from public, anon;
grant execute on function public.create_branch(uuid, text, text, text) to authenticated;

-- Base currency is a foundational accounting setting. It can only be changed
-- before the organization has operational documents or ledger entries.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'organizations_base_currency_fkey'
      and conrelid = 'public.organizations'::regclass
  ) then
    alter table public.organizations
      add constraint organizations_base_currency_fkey
      foreign key (base_currency) references public.currencies(code);
  end if;
end;
$$;

create or replace function private.guard_organization_base_currency_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.base_currency is distinct from old.base_currency then
    if not exists (
      select 1 from public.currencies c
      where c.code = new.base_currency and c.is_active
    ) then
      raise exception 'The base currency must be an active currency';
    end if;

    if exists (select 1 from public.documents d where d.organization_id = old.id)
       or exists (select 1 from public.journals j where j.organization_id = old.id)
       or exists (select 1 from public.stock_movements sm where sm.organization_id = old.id)
       or exists (select 1 from public.cash_documents cd where cd.organization_id = old.id)
       or exists (select 1 from public.production_orders po where po.organization_id = old.id)
       or exists (select 1 from public.subcontract_jobs sj where sj.organization_id = old.id) then
      raise exception 'Base currency cannot be changed after operational activity exists';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_organization_base_currency_change() from public, anon, authenticated;
drop trigger if exists organizations_guard_base_currency on public.organizations;
create trigger organizations_guard_base_currency
before update of base_currency on public.organizations
for each row execute function private.guard_organization_base_currency_change();

-- Remove self-referential RLS subqueries on user_branch_access. The previous
-- policies queried user_branch_access from its own SELECT policy and could
-- recurse when reference-data screens loaded.
create or replace function private.current_user_branch_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select uba.branch_id
  from public.user_branch_access uba
  where uba.user_id = (select auth.uid())
  order by uba.branch_id
  limit 1;
$$;

create or replace function private.has_any_permission_in_accessible_branch(p_codes text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_branch_access uba
    where uba.user_id = (select auth.uid())
      and private.has_any_permission(p_codes, uba.branch_id)
  );
$$;

revoke all on function private.current_user_branch_id() from public, anon;
revoke all on function private.has_any_permission_in_accessible_branch(text[]) from public, anon;
grant execute on function private.current_user_branch_id() to authenticated;
grant execute on function private.has_any_permission_in_accessible_branch(text[]) to authenticated;

drop policy if exists currencies_select on public.currencies;
create policy currencies_select on public.currencies for select to authenticated
using (private.has_any_permission_in_accessible_branch(
  array['dashboard.view','sales.view','purchases.view','inventory.view','accounting.view','treasury.manage','settings.manage']::text[]
));

drop policy if exists permissions_select on public.permissions;
create policy permissions_select on public.permissions for select to authenticated
using (private.has_permission('users.view', private.current_user_branch_id()) or private.has_permission('users.manage'));

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
using (id = (select auth.uid()) or private.has_permission('users.view', private.current_user_branch_id()) or private.has_permission('users.manage'));

drop policy if exists role_permissions_select on public.role_permissions;
create policy role_permissions_select on public.role_permissions for select to authenticated
using (private.has_permission('users.view', private.current_user_branch_id()) or private.has_permission('users.manage'));

drop policy if exists roles_select on public.roles;
create policy roles_select on public.roles for select to authenticated
using (private.has_permission('users.view', private.current_user_branch_id()) or private.has_permission('users.manage'));

drop policy if exists user_branch_access_select on public.user_branch_access;
create policy user_branch_access_select on public.user_branch_access for select to authenticated
using (user_id = (select auth.uid()) or private.has_permission('users.view', private.current_user_branch_id()) or private.has_permission('users.manage'));

drop policy if exists user_module_access_select on public.user_module_access;
create policy user_module_access_select on public.user_module_access for select to authenticated
using (
  private.has_permission('users.view', coalesce(branch_id, private.current_user_branch_id()))
  or private.has_permission('users.manage', coalesce(branch_id, private.current_user_branch_id()))
);

drop policy if exists user_roles_select on public.user_roles;
create policy user_roles_select on public.user_roles for select to authenticated
using (user_id = (select auth.uid()) or private.has_permission('users.view', private.current_user_branch_id()) or private.has_permission('users.manage'));
