-- Security review 2026-12-26 (P3-5, owner approved): a manual, auditable way to
-- strip personal data from a customer/supplier or an employee without touching a
-- single journal line, stock movement or invoice total. The record keeps its id,
-- its code and its financial history; only the identifying fields are cleared.
begin;

alter table public.parties
  add column if not exists anonymized_at timestamptz,
  add column if not exists anonymized_by uuid references public.profiles(id),
  add column if not exists anonymization_reason text;

alter table public.hr_employees
  add column if not exists anonymized_at timestamptz,
  add column if not exists anonymized_by uuid references public.profiles(id),
  add column if not exists anonymization_reason text;

comment on column public.parties.anonymized_at is
  'Set once the identifying fields were cleared; the party id and code stay so every document and journal keeps its link.';

create or replace function private.anonymize_party_impl(p_party_id uuid, p_reason text)
returns jsonb language plpgsql security definer
set search_path=public,private,pg_temp as $$
declare v_party public.parties%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if coalesce(length(trim(p_reason)),0) < 10 then raise exception 'A written reason of at least 10 characters is required' using errcode='22023'; end if;

  select * into v_party from public.parties where id=p_party_id for update;
  if not found then raise exception 'Party not found' using errcode='P0002'; end if;
  if not private.has_org_permission(array['parties.manage'], v_party.organization_id) then
    raise exception 'You do not have permission to manage parties in this organization' using errcode='42501';
  end if;
  if v_party.anonymized_at is not null then
    return jsonb_build_object('party_id',p_party_id,'already_anonymized',true,'anonymized_at',v_party.anonymized_at);
  end if;

  update public.parties
     set name_ar = 'طرف محذوف ' || party_code,
         name_en = null,
         tax_number = null,
         phone = null,
         email = null,
         address = null,
         is_active = false,
         anonymized_at = now(),
         anonymized_by = auth.uid(),
         anonymization_reason = trim(p_reason)
   where id = p_party_id;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_party.organization_id,null,auth.uid(),'party.anonymized','parties',p_party_id,
         jsonb_build_object('party_code',v_party.party_code,'cleared',jsonb_build_array('name_ar','name_en','tax_number','phone','email','address')),
         jsonb_build_object('reason',trim(p_reason),'anonymized_at',now()));

  return jsonb_build_object('party_id',p_party_id,'already_anonymized',false);
end; $$;

create or replace function public.anonymize_party(p_party_id uuid, p_reason text)
returns jsonb language plpgsql security invoker
set search_path=public,private,pg_temp as $$
begin
  return private.anonymize_party_impl(p_party_id, p_reason);
end; $$;

create or replace function private.anonymize_employee_impl(p_employee_id uuid, p_reason text)
returns jsonb language plpgsql security definer
set search_path=public,private,pg_temp as $$
declare v_employee public.hr_employees%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if coalesce(length(trim(p_reason)),0) < 10 then raise exception 'A written reason of at least 10 characters is required' using errcode='22023'; end if;

  select * into v_employee from public.hr_employees where id=p_employee_id for update;
  if not found then raise exception 'Employee not found' using errcode='P0002'; end if;
  if not private.has_org_permission(array['hr.manage'], v_employee.organization_id) then
    raise exception 'You do not have permission to manage employees in this organization' using errcode='42501';
  end if;
  if v_employee.anonymized_at is not null then
    return jsonb_build_object('employee_id',p_employee_id,'already_anonymized',true,'anonymized_at',v_employee.anonymized_at);
  end if;

  update public.hr_employees
     set full_name_ar = 'موظف محذوف ' || employee_number,
         full_name_en = null,
         phone = null,
         email = null,
         notes = null,
         anonymized_at = now(),
         anonymized_by = auth.uid(),
         anonymization_reason = trim(p_reason)
   where id = p_employee_id;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_employee.organization_id,v_employee.branch_id,auth.uid(),'hr_employee.anonymized','hr_employees',p_employee_id,
         jsonb_build_object('employee_number',v_employee.employee_number,'cleared',jsonb_build_array('full_name_ar','full_name_en','phone','email','notes')),
         jsonb_build_object('reason',trim(p_reason),'anonymized_at',now()));

  return jsonb_build_object('employee_id',p_employee_id,'already_anonymized',false);
end; $$;

create or replace function public.anonymize_employee(p_employee_id uuid, p_reason text)
returns jsonb language plpgsql security invoker
set search_path=public,private,pg_temp as $$
begin
  return private.anonymize_employee_impl(p_employee_id, p_reason);
end; $$;

-- The public wrappers are SECURITY INVOKER, so the caller needs EXECUTE on the impl;
-- the impl is safe to expose because it checks auth.uid() and the organization
-- permission inline before touching a row.
revoke all on function private.anonymize_party_impl(uuid,text) from public, anon;
revoke all on function private.anonymize_employee_impl(uuid,text) from public, anon;
grant execute on function private.anonymize_party_impl(uuid,text) to authenticated;
grant execute on function private.anonymize_employee_impl(uuid,text) to authenticated;
revoke all on function public.anonymize_party(uuid,text) from public, anon;
revoke all on function public.anonymize_employee(uuid,text) from public, anon;
grant execute on function public.anonymize_party(uuid,text) to authenticated;
grant execute on function public.anonymize_employee(uuid,text) to authenticated;

commit;
