-- Prevent cash boxes and bank accounts from pointing at aggregate, inactive,
-- non-asset, or non-posting ledger accounts. Existing mappings are not rewritten.
create or replace function private.validate_treasury_gl_account_mapping()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_organization_id uuid;
  v_account public.chart_of_accounts%rowtype;
begin
  select b.organization_id
    into v_organization_id
  from public.branches b
  where b.id = new.branch_id;

  if v_organization_id is null then
    raise exception 'Treasury branch is invalid' using errcode = '23503';
  end if;

  select *
    into v_account
  from public.chart_of_accounts a
  where a.id = new.gl_account_id
    and a.organization_id = v_organization_id;

  if not found
     or not v_account.is_active
     or not v_account.allow_posting
     or v_account.account_type <> 'asset'
     or (v_account.account_code not like '10%' and v_account.account_code not like '11%') then
    raise exception 'Treasury GL account must be an active posting asset account in the 10xx/11xx range for the same organization'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

revoke all on function private.validate_treasury_gl_account_mapping() from public, anon, authenticated, service_role;

drop trigger if exists validate_cash_box_gl_account on public.cash_boxes;
create trigger validate_cash_box_gl_account
before insert or update of branch_id, gl_account_id
on public.cash_boxes
for each row
execute function private.validate_treasury_gl_account_mapping();

drop trigger if exists validate_bank_account_gl_account on public.bank_accounts;
create trigger validate_bank_account_gl_account
before insert or update of branch_id, gl_account_id
on public.bank_accounts
for each row
execute function private.validate_treasury_gl_account_mapping();

comment on function private.validate_treasury_gl_account_mapping() is
'Rejects treasury cash/bank GL mappings that are cross-organization, inactive, non-posting, non-asset, or outside the configured cash/bank account-code ranges.';
