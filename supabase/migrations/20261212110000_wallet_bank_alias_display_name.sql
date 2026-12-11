-- The legacy bank-account alias behind a wallet kept overwriting its
-- display name (account_name) with the wallet number, so merged wallets
-- showed the phone number instead of "Wallet - Mahmoud" / "Wallet - Sameh".
-- The sync trigger now prefers the wallet name and only falls back to the
-- wallet number, and existing aliases are renamed to match.

create or replace function private.sync_wallet_legacy_bank_account()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_legacy_id uuid;
  v_legacy_code text;
begin
  if new.legacy_bank_account_id is null then
    v_legacy_code := 'LEGACY-WALLET-' || regexp_replace(upper(new.wallet_code), '[^A-Z0-9]+', '-', 'g');
    select ba.id into v_legacy_id
    from public.bank_accounts ba
    where ba.branch_id = new.branch_id and ba.bank_code = v_legacy_code;

    if v_legacy_id is null then
      insert into public.bank_accounts(
        branch_id, bank_code, bank_name_ar, bank_name_en, account_name,
        account_number, iban, currency_code, gl_account_id, is_active, wallet_account_id
      ) values (
        new.branch_id, v_legacy_code, new.name_ar, new.name_en,
        coalesce(nullif(trim(new.name_en), ''), nullif(trim(new.wallet_number), ''), new.name_ar),
        nullif(trim(new.wallet_number), ''), null, new.currency_code,
        new.gl_account_id, new.is_active, new.id
      ) returning id into v_legacy_id;
    else
      update public.bank_accounts set wallet_account_id=new.id where id=v_legacy_id;
    end if;
    new.legacy_bank_account_id := v_legacy_id;
  else
    update public.bank_accounts
      set bank_name_ar = new.name_ar,
          bank_name_en = new.name_en,
          account_name = coalesce(nullif(trim(new.name_en), ''), nullif(trim(new.wallet_number), ''), new.name_ar),
          account_number = nullif(trim(new.wallet_number), ''),
          currency_code = new.currency_code,
          gl_account_id = new.gl_account_id,
          is_active = new.is_active,
          wallet_account_id = new.id
      where id = new.legacy_bank_account_id
        and branch_id = new.branch_id;
  end if;
  return new;
end;
$function$;

update public.bank_accounts ba
set account_name = coalesce(nullif(trim(wa.name_en), ''), nullif(trim(wa.wallet_number), ''), wa.name_ar)
from public.wallet_accounts wa
where wa.legacy_bank_account_id = ba.id
  and ba.account_name is distinct from coalesce(nullif(trim(wa.name_en), ''), nullif(trim(wa.wallet_number), ''), wa.name_ar);
