-- Give treasury documents an explicit wallet identity while retaining legacy bank-account
-- references for existing posting RPCs and historical documents.
alter table public.cash_documents
  add column if not exists wallet_account_id uuid references public.wallet_accounts(id);
alter table public.cash_document_tenders
  add column if not exists wallet_account_id uuid references public.wallet_accounts(id);
alter table public.cash_transfers
  add column if not exists source_wallet_account_id uuid references public.wallet_accounts(id),
  add column if not exists destination_wallet_account_id uuid references public.wallet_accounts(id);
alter table public.treasury_opening_balances
  add column if not exists wallet_account_id uuid references public.wallet_accounts(id);

create index if not exists cash_documents_wallet_account_idx on public.cash_documents(wallet_account_id) where wallet_account_id is not null;
create index if not exists cash_document_tenders_wallet_account_idx on public.cash_document_tenders(wallet_account_id) where wallet_account_id is not null;
create index if not exists cash_transfers_source_wallet_idx on public.cash_transfers(source_wallet_account_id) where source_wallet_account_id is not null;
create index if not exists cash_transfers_destination_wallet_idx on public.cash_transfers(destination_wallet_account_id) where destination_wallet_account_id is not null;
create index if not exists treasury_opening_balances_wallet_idx on public.treasury_opening_balances(wallet_account_id) where wallet_account_id is not null;

-- A legacy bank-account alias keeps current, proven posting routines working while the
-- application and transaction records use wallet_account_id as the visible account identity.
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
        account_number, iban, currency_code, gl_account_id, is_active
      ) values (
        new.branch_id, v_legacy_code, new.name_ar, new.name_en,
        coalesce(nullif(trim(new.wallet_number), ''), new.name_en),
        nullif(trim(new.wallet_number), ''), null, new.currency_code,
        new.gl_account_id, new.is_active
      ) returning id into v_legacy_id;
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
          is_active = new.is_active
      where id = new.legacy_bank_account_id
        and branch_id = new.branch_id;
  end if;
  return new;
end;
$function$;

revoke all on function private.sync_wallet_legacy_bank_account() from public, anon, authenticated;
drop trigger if exists wallet_accounts_sync_legacy_bank on public.wallet_accounts;
create trigger wallet_accounts_sync_legacy_bank_insert
before insert on public.wallet_accounts
for each row execute function private.sync_wallet_legacy_bank_account();
create trigger wallet_accounts_sync_legacy_bank_update
before update of wallet_code, name_ar, name_en, wallet_number, currency_code, gl_account_id, is_active, legacy_bank_account_id
on public.wallet_accounts
for each row execute function private.sync_wallet_legacy_bank_account();

-- Generate the hidden legacy alias for the newly-created Mahmoud wallet, then require
-- every wallet to have one so existing posting RPCs can resolve its GL account safely.
update public.wallet_accounts
set name_ar = name_ar
where wallet_code = 'WALLET-MAHMOUD' and legacy_bank_account_id is null;

alter table public.wallet_accounts
  alter column legacy_bank_account_id set not null;

create or replace function private.guard_wallet_deactivation()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_balance numeric;
begin
  if old.is_active and not new.is_active then
    select coalesce(sum(jl.debit - jl.credit), 0)
      into v_balance
    from public.journal_lines jl
    join public.journals j on j.id = jl.journal_id
    where jl.account_id = old.gl_account_id
      and j.branch_id = old.branch_id
      and j.status = 'posted';

    if abs(round(coalesce(v_balance, 0), 2)) > 0.005 then
      raise exception 'Wallet cannot be deactivated while its posted balance is non-zero' using errcode='23514';
    end if;

    if exists (
      select 1 from public.cash_documents cd
      where cd.branch_id = old.branch_id
        and cd.status in ('draft','approved')
        and (
          cd.wallet_account_id = old.id
          or cd.bank_account_id = old.legacy_bank_account_id
          or exists (
            select 1 from public.cash_document_tenders t
            where t.cash_document_id = cd.id
              and (t.wallet_account_id = old.id or t.bank_account_id = old.legacy_bank_account_id)
          )
        )
    ) then
      raise exception 'Wallet cannot be deactivated while pending vouchers use it' using errcode='23514';
    end if;

    if exists (
      select 1 from public.cash_transfers tr
      where tr.branch_id = old.branch_id
        and tr.status = 'draft'
        and (
          tr.source_wallet_account_id = old.id
          or tr.destination_wallet_account_id = old.id
          or tr.source_bank_account_id = old.legacy_bank_account_id
          or tr.destination_bank_account_id = old.legacy_bank_account_id
        )
    ) then
      raise exception 'Wallet cannot be deactivated while pending transfers use it' using errcode='23514';
    end if;
  end if;

  return new;
end;
$function$;
revoke all on function private.guard_wallet_deactivation() from public, anon, authenticated;
drop trigger if exists wallet_accounts_guard_deactivation on public.wallet_accounts;
create trigger wallet_accounts_guard_deactivation
before update of is_active on public.wallet_accounts
for each row execute function private.guard_wallet_deactivation();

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
    if new.wallet_account_id is not null then
      raise exception 'Wallet account is valid only for wallet vouchers' using errcode='22023';
    end if;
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
revoke all on function private.sync_cash_document_wallet_link() from public, anon, authenticated;
drop trigger if exists cash_documents_sync_wallet_link on public.cash_documents;
create trigger cash_documents_sync_wallet_link
before insert or update of payment_method, bank_account_id, wallet_account_id
on public.cash_documents
for each row execute function private.sync_cash_document_wallet_link();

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
    if new.wallet_account_id is not null then
      raise exception 'Wallet account is valid only for wallet tenders' using errcode='22023';
    end if;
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
revoke all on function private.sync_cash_document_tender_wallet_link() from public, anon, authenticated;
drop trigger if exists cash_document_tenders_sync_wallet_link on public.cash_document_tenders;
create trigger cash_document_tenders_sync_wallet_link
before insert or update of payment_method, bank_account_id, wallet_account_id
on public.cash_document_tenders
for each row execute function private.sync_cash_document_tender_wallet_link();

create or replace function private.sync_cash_transfer_wallet_links()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_legacy_id uuid;
  v_wallet_id uuid;
begin
  if new.source_wallet_account_id is null and new.source_type = 'bank' and new.source_bank_account_id is not null then
    select wa.id into v_wallet_id from public.wallet_accounts wa
    where wa.legacy_bank_account_id = new.source_bank_account_id and wa.branch_id = new.branch_id;
    new.source_wallet_account_id := v_wallet_id;
  elsif new.source_wallet_account_id is not null then
    select wa.legacy_bank_account_id into v_legacy_id from public.wallet_accounts wa
    where wa.id = new.source_wallet_account_id and wa.branch_id = new.branch_id and wa.is_active;
    if v_legacy_id is null then raise exception 'Source wallet is inactive or outside this branch' using errcode='22023'; end if;
    new.source_type := 'bank';
    new.source_cash_box_id := null;
    new.source_bank_account_id := v_legacy_id;
  end if;

  if new.destination_wallet_account_id is null and new.destination_type = 'bank' and new.destination_bank_account_id is not null then
    select wa.id into v_wallet_id from public.wallet_accounts wa
    where wa.legacy_bank_account_id = new.destination_bank_account_id and wa.branch_id = new.branch_id;
    new.destination_wallet_account_id := v_wallet_id;
  elsif new.destination_wallet_account_id is not null then
    select wa.legacy_bank_account_id into v_legacy_id from public.wallet_accounts wa
    where wa.id = new.destination_wallet_account_id and wa.branch_id = new.branch_id and wa.is_active;
    if v_legacy_id is null then raise exception 'Destination wallet is inactive or outside this branch' using errcode='22023'; end if;
    new.destination_type := 'bank';
    new.destination_cash_box_id := null;
    new.destination_bank_account_id := v_legacy_id;
  end if;

  return new;
end;
$function$;
revoke all on function private.sync_cash_transfer_wallet_links() from public, anon, authenticated;
drop trigger if exists cash_transfers_sync_wallet_links on public.cash_transfers;
create trigger cash_transfers_sync_wallet_links
before insert or update of source_type, source_bank_account_id, source_wallet_account_id, destination_type, destination_bank_account_id, destination_wallet_account_id
on public.cash_transfers
for each row execute function private.sync_cash_transfer_wallet_links();

create or replace function private.sync_treasury_opening_wallet_link()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_wallet_id uuid;
  v_legacy_id uuid;
begin
  if new.wallet_account_id is null and new.bank_account_id is not null then
    select wa.id into v_wallet_id from public.wallet_accounts wa
    where wa.legacy_bank_account_id = new.bank_account_id and wa.branch_id = new.branch_id;
    new.wallet_account_id := v_wallet_id;
  elsif new.wallet_account_id is not null then
    select wa.legacy_bank_account_id into v_legacy_id from public.wallet_accounts wa
    where wa.id = new.wallet_account_id and wa.branch_id = new.branch_id and wa.is_active;
    if v_legacy_id is null then raise exception 'Wallet is inactive or outside this branch' using errcode='22023'; end if;
    if new.bank_account_id is null then new.bank_account_id := v_legacy_id;
    elsif new.bank_account_id <> v_legacy_id then raise exception 'Wallet and legacy posting account do not match' using errcode='23514'; end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.sync_treasury_opening_wallet_link() from public, anon, authenticated;
drop trigger if exists treasury_opening_balances_sync_wallet_link on public.treasury_opening_balances;
create trigger treasury_opening_balances_sync_wallet_link
before insert or update of bank_account_id, wallet_account_id
on public.treasury_opening_balances
for each row execute function private.sync_treasury_opening_wallet_link();

-- Backfill the explicit wallet identity while preserving every existing legacy bank FK
-- and every posted journal line.
update public.cash_documents cd
set wallet_account_id = wa.id
from public.wallet_accounts wa
where cd.payment_method = 'wallet'
  and cd.bank_account_id = wa.legacy_bank_account_id
  and cd.wallet_account_id is null;

update public.cash_document_tenders t
set wallet_account_id = wa.id
from public.wallet_accounts wa
where t.payment_method = 'wallet'
  and t.bank_account_id = wa.legacy_bank_account_id
  and t.wallet_account_id is null;

update public.cash_transfers tr
set source_wallet_account_id = wa.id
from public.wallet_accounts wa
where tr.source_type = 'bank'
  and tr.source_bank_account_id = wa.legacy_bank_account_id
  and tr.source_wallet_account_id is null;

update public.cash_transfers tr
set destination_wallet_account_id = wa.id
from public.wallet_accounts wa
where tr.destination_type = 'bank'
  and tr.destination_bank_account_id = wa.legacy_bank_account_id
  and tr.destination_wallet_account_id is null;

update public.treasury_opening_balances ob
set wallet_account_id = wa.id
from public.wallet_accounts wa
where ob.bank_account_id = wa.legacy_bank_account_id
  and ob.wallet_account_id is null;
