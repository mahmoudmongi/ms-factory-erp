-- Dashboard payables must equal the net 2100 control balance. The previous
-- sign filter ignored supplier debit balances (advances), so one supplier with
-- a 5,000 debit made payables 80,829.52 instead of the ledger's 75,829.52 and
-- the working-capital card -1,070.52 instead of 3,929.48.
create or replace function public.dashboard_party_balance_totals(p_organization_id uuid, p_as_of_date date)
returns table(receivables numeric, payables numeric)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_organization_id is null then
    raise exception 'A valid organization is required' using errcode = '22023';
  end if;
  if not private.has_org_permission(
       array['dashboard.view','sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','purchases.receive','accounting.view','treasury.view','treasury.manage','reports.view','settings.view','settings.manage','parties.view','parties.manage'],
       p_organization_id) then
    raise exception 'Party balance permission required' using errcode = '42501';
  end if;

  return query
  select
    coalesce(sum(b.balance) filter (where b.balance > 0 and p.party_kind in ('customer','both')), 0),
    coalesce(-sum(b.balance) filter (where p.party_kind in ('supplier','subcontractor')), 0)
      + coalesce(-sum(b.balance) filter (where b.balance < 0 and p.party_kind = 'both'), 0)
  from public.party_balances(p_organization_id, p_as_of_date) b
  join public.parties p on p.id = b.party_id and p.organization_id = p_organization_id;
end;
$function$;

revoke all on function public.dashboard_party_balance_totals(uuid, date) from public, anon;
grant execute on function public.dashboard_party_balance_totals(uuid, date) to authenticated, service_role;
