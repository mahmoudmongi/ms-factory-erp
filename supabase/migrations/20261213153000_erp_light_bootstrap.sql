-- Light bootstrap RPC (performance: legacy-model transfer, recommendation 2).
-- The legacy app downloaded one giant bootstrap payload containing the whole
-- transaction history (journals, lines, invoices, movements) before showing
-- any screen. This function is the deliberate opposite: ONE small JSON with
-- only the authenticated scope (organization branding/settings + branch),
-- the caller's module access, the three invoice-workflow reference lists
-- (active warehouses/units/currencies — the public tables every invoice
-- picker already caches), and row counts for the two main catalogs.
-- It contains NO journal, movement, invoice or balance history, and the
-- client never blocks first paint on it: it runs in idle/background time
-- with a timeout and falls back to the individual cached queries when this
-- function is absent or errors. Authorization mirrors
-- private.get_my_module_access_impl: active profile + explicit branch grant
-- are revalidated here because the impl is SECURITY DEFINER.
create or replace function private.erp_light_bootstrap_impl(p_branch_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_organization_id uuid;
  v_org jsonb;
  v_branch jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.profiles p where p.id = v_uid and p.is_active
  ) then
    raise exception 'User is inactive' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.user_branch_access a
    where a.user_id = v_uid and a.branch_id = p_branch_id
  ) then
    raise exception 'Branch access is not assigned' using errcode = '42501';
  end if;

  select b.organization_id into v_organization_id
  from public.branches b
  where b.id = p_branch_id and b.is_active;
  if v_organization_id is null then
    raise exception 'Branch not found' using errcode = 'P0002';
  end if;

  select to_jsonb(o) into v_org
  from (
    select id, base_currency, name_ar, name_en, address, tax_number, logo_path, tax_enabled
    from public.organizations o
    where o.id = v_organization_id
  ) o;

  select to_jsonb(b) into v_branch
  from (
    select id, code, name_ar, name_en, organization_id
    from public.branches b
    where b.id = p_branch_id
  ) b;

  return jsonb_build_object(
    'organization', v_org,
    'branch', v_branch,
    'modules', coalesce((
      select jsonb_agg(to_jsonb(m) order by m.module_code)
      from private.get_my_module_access_impl(p_branch_id) m
    ), '[]'::jsonb),
    'references', jsonb_build_object(
      'warehouses', coalesce((
        select jsonb_agg(to_jsonb(w) order by w.code)
        from (
          select id, code, name_ar, name_en, warehouse_type
          from public.warehouses w
          where w.branch_id = p_branch_id and w.is_active
        ) w
      ), '[]'::jsonb),
      'units', coalesce((
        select jsonb_agg(to_jsonb(u) order by u.code)
        from (
          select code, name_ar, name_en
          from public.units_of_measure u
          where u.is_active
        ) u
      ), '[]'::jsonb),
      'currencies', coalesce((
        select jsonb_agg(to_jsonb(c) order by c.code)
        from (
          select code, name_ar, name_en
          from public.currencies c
          where c.is_active
        ) c
      ), '[]'::jsonb)
    ),
    'counts', jsonb_build_object(
      'parties', (select count(*) from public.parties p where p.organization_id = v_organization_id),
      'products', (select count(*) from public.products p where p.organization_id = v_organization_id),
      'warehouses', (select count(*) from public.warehouses w where w.branch_id = p_branch_id)
    )
  );
end;
$function$;

revoke all on function private.erp_light_bootstrap_impl(uuid) from public, anon;
grant execute on function private.erp_light_bootstrap_impl(uuid) to authenticated;

create or replace function public.erp_light_bootstrap(p_branch_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $function$
  select private.erp_light_bootstrap_impl(p_branch_id);
$function$;

revoke all on function public.erp_light_bootstrap(uuid) from public, anon;
grant execute on function public.erp_light_bootstrap(uuid) to authenticated;

comment on function public.erp_light_bootstrap(uuid) is
'Light post-login bootstrap: organization branding/settings, branch, caller module access, active warehouses/units/currencies references and catalog counts in one small JSON. No transaction history; client uses it opportunistically in the background with fallback.';
