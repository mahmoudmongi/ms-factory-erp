-- Mark the compatibility bank-account aliases so every module can hide them from bank choices.
alter table public.bank_accounts
  add column if not exists wallet_account_id uuid;

do $block$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.bank_accounts'::regclass
      and conname='bank_accounts_wallet_account_id_fkey'
  ) then
    alter table public.bank_accounts
      add constraint bank_accounts_wallet_account_id_fkey
      foreign key (wallet_account_id) references public.wallet_accounts(id)
      deferrable initially deferred;
  end if;
end;
$block$;

create unique index if not exists bank_accounts_wallet_account_id_uidx
  on public.bank_accounts(wallet_account_id)
  where wallet_account_id is not null;

update public.bank_accounts ba
set wallet_account_id=wa.id
from public.wallet_accounts wa
where wa.legacy_bank_account_id=ba.id
  and ba.wallet_account_id is distinct from wa.id;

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
        coalesce(nullif(trim(new.wallet_number), ''), new.name_en),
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
          account_name = coalesce(nullif(trim(new.wallet_number), ''), new.name_en),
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