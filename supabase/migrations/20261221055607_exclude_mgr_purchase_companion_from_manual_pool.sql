-- Companion MGRJV-P journals adjust the invoice payable/cost basis; they are not
-- independent manual settlements. Exclude originals and their reversals from FIFO pools.
CREATE OR REPLACE FUNCTION private.invoice_manual_settlement_pool(p_branch_id uuid, p_party_id uuid, p_account_code text)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_org_id uuid; v_pool numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_branch_id is null or p_party_id is null or p_account_code not in ('1200','2100') then
    raise exception 'Invalid branch, party or control account for manual settlement' using errcode='22023';
  end if;
  select b.organization_id into v_org_id from public.branches b where b.id=p_branch_id;
  if not found then raise exception 'Branch not found' using errcode='P0002'; end if;
  if not exists(
    select 1 from public.parties p
    where p.id=p_party_id and p.organization_id=v_org_id
      and ((p_account_code='1200' and p.party_kind in ('customer','both'))
        or (p_account_code='2100' and p.party_kind in ('supplier','both','subcontractor')))
  ) then return 0; end if;
  if p_account_code='1200' then
    if not private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id) then
      raise exception 'Sales invoice settlement permission required' using errcode='42501';
    end if;
  else
    if not private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id) then
      raise exception 'Purchase invoice settlement permission required' using errcode='42501';
    end if;
  end if;
  select greatest(case p_account_code
    when '1200' then coalesce(sum(coalesce(jl.credit,0)-coalesce(jl.debit,0)),0)
    when '2100' then coalesce(sum(coalesce(jl.debit,0)-coalesce(jl.credit,0)),0)
    else 0 end,0)
  into v_pool
  from public.journal_lines jl
  join public.journals j on j.id=jl.journal_id
    and j.status='posted' and j.branch_id=p_branch_id and j.organization_id=v_org_id
  where jl.party_id=p_party_id and jl.account_code=p_account_code
    and not exists(select 1 from public.sales_invoices si where si.journal_id=j.id)
    and not exists(select 1 from public.purchase_invoices pi where pi.journal_id=j.id)
    and not exists(select 1 from public.cash_documents cd where cd.journal_id=j.id and cd.organization_id=j.organization_id)
    and not exists(select 1 from public.sales_returns sr where sr.journal_id=j.id and sr.organization_id=j.organization_id)
    and not exists(select 1 from public.purchase_returns pr where pr.journal_id=j.id and pr.organization_id=j.organization_id)
    and coalesce(j.journal_number,'') !~ '^MGRJV-P[0-9]+$'
    and not exists(
      select 1 from public.journals original
      where original.id=j.reversal_of and original.branch_id=j.branch_id
        and original.journal_number ~ '^MGRJV-P[0-9]+$'
    )
    and coalesce(j.description,'') !~ '^Reversal of MGRJV-P[0-9]+[[:space:]]—';
  return coalesce(v_pool,0);
end;
$function$;
