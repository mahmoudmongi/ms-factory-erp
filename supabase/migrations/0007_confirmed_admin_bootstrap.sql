-- Only a confirmed email account may claim the first administrator role.
create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_role uuid;
  v_branch uuid;
begin
  insert into public.profiles (id, display_name, preferred_language)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(coalesce(new.email, 'user'), '@', 1)),
    case when new.raw_user_meta_data ->> 'preferred_language' = 'en' then 'en' else 'ar' end
  )
  on conflict (id) do nothing;

  -- A pending/unconfirmed email cannot claim the bootstrap administrator role.
  if new.email_confirmed_at is null then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('ms_factory_first_admin_bootstrap'));

  select id into v_admin_role from public.roles where code = 'admin';
  select id into v_branch from public.branches where code = 'MAIN' order by created_at limit 1;

  if v_admin_role is not null and v_branch is not null
     and not exists (
       select 1 from public.user_roles ur
       join public.roles r on r.id = ur.role_id
       where r.code = 'admin'
     ) then
    insert into public.user_roles (user_id, role_id)
    values (new.id, v_admin_role)
    on conflict do nothing;

    insert into public.user_branch_access (user_id, branch_id)
    values (new.id, v_branch)
    on conflict do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists ms_factory_auth_user_created on auth.users;
create trigger ms_factory_auth_user_created
after insert or update of email_confirmed_at on auth.users
for each row execute function private.handle_new_auth_user();
