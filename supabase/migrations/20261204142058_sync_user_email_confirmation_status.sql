
alter table public.profiles add column if not exists email_confirmed boolean not null default false;
update public.profiles p set email_confirmed=(u.email_confirmed_at is not null) from auth.users u where u.id=p.id;

create or replace function private.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path=''
as $function$
declare v_admin_role uuid;v_branch uuid;
begin
 insert into public.profiles(id,display_name,preferred_language,email,email_confirmed)
 values(new.id,coalesce(nullif(new.raw_user_meta_data->>'display_name',''),split_part(coalesce(new.email,'user'),'@',1)),
  case when new.raw_user_meta_data->>'preferred_language'='en' then 'en' else 'ar' end,new.email,new.email_confirmed_at is not null)
 on conflict(id) do update set email=excluded.email,email_confirmed=excluded.email_confirmed;
 if new.email_confirmed_at is null then return new; end if;
 perform pg_advisory_xact_lock(hashtext('ms_factory_first_admin_bootstrap'));
 select id into v_admin_role from public.roles where code='admin';
 select id into v_branch from public.branches where code='MAIN' order by created_at limit 1;
 if v_admin_role is not null and v_branch is not null and not exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code='admin') then
  insert into public.user_roles(user_id,role_id) values(new.id,v_admin_role) on conflict do nothing;
  insert into public.user_branch_access(user_id,branch_id) values(new.id,v_branch) on conflict do nothing;
 end if;
 return new;
end;$function$;

create or replace function private.sync_auth_user_confirmation()
returns trigger language plpgsql security definer set search_path=''
as $function$
begin
 update public.profiles set email=new.email,email_confirmed=(new.email_confirmed_at is not null) where id=new.id;
 return new;
end;$function$;
drop trigger if exists sync_auth_user_confirmation on auth.users;
create trigger sync_auth_user_confirmation
 after update of email,email_confirmed_at on auth.users
 for each row when (old.email is distinct from new.email or old.email_confirmed_at is distinct from new.email_confirmed_at)
 execute function private.sync_auth_user_confirmation();
revoke all on function private.sync_auth_user_confirmation() from public,anon,authenticated;
