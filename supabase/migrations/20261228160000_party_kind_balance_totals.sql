-- Dashboard receivables counted every positive party balance, including a supplier
-- that holds a debit (advance) balance. Owner reported 2026-12-28: «مستحق من العملاء»
-- showed 142,533.98 while 5,674.98 of it was a supplier balance; the correct customer
-- receivable is 136,859.00 and the supplier debit belongs to account 2100, not 1200.
--
-- party_balances() only returns (party_id, balance), so the totals now join parties and
-- split by party_kind exactly like the ledger's control-account mapping:
--   receivables = positive balances of parties in ('customer','both')  -> account 1200
--   payables    = negative balances of parties in ('supplier','both','subcontractor') -> account 2100
-- A 'both' party stays in whichever side its balance sign puts it. Balances of the other
-- kind are ignored on that side; the party statement still shows them.
--
-- The function is SECURITY DEFINER with the same permission gate as party_balances(),
-- because the parties RLS policy does not cover every role party_balances accepts
-- (e.g. dashboard.view only); as invoker the join would silently drop those parties.
-- It only reads the caller's organization and raises before any read otherwise.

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
    coalesce(-sum(b.balance) filter (where b.balance < 0 and p.party_kind in ('supplier','both','subcontractor')), 0)
  from public.party_balances(p_organization_id, p_as_of_date) b
  join public.parties p on p.id = b.party_id and p.organization_id = p_organization_id;
end;
$function$;

revoke all on function public.dashboard_party_balance_totals(uuid, date) from public, anon;
grant execute on function public.dashboard_party_balance_totals(uuid, date) to authenticated, service_role;
