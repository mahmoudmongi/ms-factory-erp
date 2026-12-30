-- Party balances must equal the 1200/2100 control accounts. The imported
-- Manager data carries vouchers and invoices whose document amounts do not
-- always match their journal lines, so aggregating documents drifted from GL.
-- Journal lines are the ledger owner: every posted 1200/2100 line carries the
-- party, and every voucher/invoice is already reflected there.
create or replace function public.party_balances(p_organization_id uuid, p_as_of_date date)
returns table(party_id uuid, balance numeric)
language plpgsql
stable
security definer
set search_path to ''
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
  select jl.party_id, sum(jl.debit - jl.credit)::numeric
  from public.journals j
  join public.journal_lines jl on jl.journal_id = j.id
  where j.organization_id = p_organization_id
    and j.status = 'posted'
    and (p_as_of_date is null or j.journal_date <= p_as_of_date)
    and jl.account_code in ('1200', '2100')
    and jl.party_id is not null
  group by jl.party_id;
end;
$function$;
