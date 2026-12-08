-- A multi-source voucher header is intentionally mixed; wallet identity belongs to its tender rows.
create or replace function private.sync_cash_document_wallet_link()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_wallet_id uuid;
  v_legacy_id uuid;
begin
  if new.payment_method <> 'wallet' then
    new.wallet_account_id := null;
    return new;
  end if;

  if new.wallet_account_id is null and new.bank_account_id is not null then
    select wa.id into v_wallet_id
    from public.wallet_accounts wa
    where wa.legacy_bank_account_id = new.bank_account_id
      and wa.branch_id = new.branch_id;
    new.wallet_account_id := v_wallet_id;
  elsif new.wallet_account_id is not null then
    select wa.legacy_bank_account_id into v_legacy_id
    from public.wallet_accounts wa
    where wa.id = new.wallet_account_id
      and wa.branch_id = new.branch_id
      and wa.is_active;
    if v_legacy_id is null then
      raise exception 'Wallet is inactive or does not belong to this branch' using errcode='22023';
    end if;
    if new.bank_account_id is null then
      new.bank_account_id := v_legacy_id;
    elsif new.bank_account_id <> v_legacy_id then
      raise exception 'Wallet and legacy posting account do not match' using errcode='23514';
    end if;
  end if;

  return new;
end;
$function$;

create or replace function private.sync_cash_document_tender_wallet_link()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_branch_id uuid;
  v_wallet_id uuid;
  v_legacy_id uuid;
begin
  select d.branch_id into v_branch_id
  from public.cash_documents d
  where d.id = new.cash_document_id;

  if new.payment_method <> 'wallet' then
    new.wallet_account_id := null;
    return new;
  end if;

  if new.wallet_account_id is null and new.bank_account_id is not null then
    select wa.id into v_wallet_id
    from public.wallet_accounts wa
    where wa.legacy_bank_account_id = new.bank_account_id
      and wa.branch_id = v_branch_id;
    new.wallet_account_id := v_wallet_id;
  elsif new.wallet_account_id is not null then
    select wa.legacy_bank_account_id into v_legacy_id
    from public.wallet_accounts wa
    where wa.id = new.wallet_account_id
      and wa.branch_id = v_branch_id
      and wa.is_active;
    if v_legacy_id is null then
      raise exception 'Wallet is inactive or does not belong to this voucher branch' using errcode='22023';
    end if;
    if new.bank_account_id is null then
      new.bank_account_id := v_legacy_id;
    elsif new.bank_account_id <> v_legacy_id then
      raise exception 'Wallet and legacy posting account do not match' using errcode='23514';
    end if;
  end if;

  return new;
end;
$function$;