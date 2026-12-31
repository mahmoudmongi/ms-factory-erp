-- CRM helpers: close the implicit PUBLIC grant on the normalisers and make the
-- duplicate search verify CRM access to the requested organization. Without the
-- guard any authenticated user could read names/phones of another organization's
-- leads by calling the public wrapper with a foreign organization id.

revoke all on function private.crm_norm_phone(text) from public, anon;
revoke all on function private.crm_norm_name(text) from public, anon;
grant execute on function private.crm_norm_phone(text) to authenticated;
grant execute on function private.crm_norm_name(text) to authenticated;

create or replace function private.crm_find_duplicates_impl(
  p_organization_id uuid, p_full_name text, p_company_name text, p_phone text, p_email text,
  p_exclude_lead_id uuid default null)
returns table (
  lead_id uuid, lead_number text, full_name text, company_name text, phone text, email text,
  status text, assigned_to_name text, created_at timestamptz, match_score integer, matched_fields text)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not private.has_org_permission(
      array['crm.view', 'crm.leads.create', 'crm.leads.edit', 'crm.leads.import', 'crm.distribute'],
      p_organization_id) then
    raise exception 'CRM permission required' using errcode = '42501';
  end if;

  return query
  with input as (
    select private.crm_norm_phone(p_phone) as phone_key,
           nullif(lower(trim(coalesce(p_email, ''))), '') as email_key,
           private.crm_norm_name(p_company_name) as company_key,
           private.crm_norm_name(p_full_name) as name_key
  )
  select l.id, l.lead_number, l.full_name, l.company_name, l.phone, l.email, l.status,
         pr.display_name,
         l.created_at,
         least(100, (case when i.phone_key is not null and private.crm_norm_phone(l.phone) = i.phone_key then 100 else 0 end
          + case when i.phone_key is not null and private.crm_norm_phone(l.phone_alt) = i.phone_key then 90 else 0 end
          + case when i.email_key is not null and lower(trim(coalesce(l.email, ''))) = i.email_key then 100 else 0 end
          + case when i.company_key is not null and private.crm_norm_name(l.company_name) = i.company_key then 60 else 0 end
          + case when i.name_key is not null and private.crm_norm_name(l.full_name) = i.name_key then 50 else 0 end
         ))::integer as score,
         concat_ws(' · ',
           case when i.phone_key is not null and (private.crm_norm_phone(l.phone) = i.phone_key or private.crm_norm_phone(l.phone_alt) = i.phone_key) then 'phone' end,
           case when i.email_key is not null and lower(trim(coalesce(l.email, ''))) = i.email_key then 'email' end,
           case when i.company_key is not null and private.crm_norm_name(l.company_name) = i.company_key then 'company' end,
           case when i.name_key is not null and private.crm_norm_name(l.full_name) = i.name_key then 'name' end
         ) as matched
    from public.crm_leads l
    cross join input i
    left join public.profiles pr on pr.id = l.assigned_to
   where l.organization_id = p_organization_id
     and (p_exclude_lead_id is null or l.id <> p_exclude_lead_id)
     and l.status <> 'archived'
     and (
       (i.phone_key is not null and (private.crm_norm_phone(l.phone) = i.phone_key or private.crm_norm_phone(l.phone_alt) = i.phone_key))
       or (i.email_key is not null and lower(trim(coalesce(l.email, ''))) = i.email_key)
       or (i.company_key is not null and private.crm_norm_name(l.company_name) = i.company_key)
       or (i.name_key is not null and private.crm_norm_name(l.full_name) = i.name_key)
     )
   order by score desc, l.created_at desc
   limit 20;
end;
$function$;

revoke all on function private.crm_find_duplicates_impl(uuid, text, text, text, text, uuid) from public, anon;
grant execute on function private.crm_find_duplicates_impl(uuid, text, text, text, text, uuid) to authenticated;
