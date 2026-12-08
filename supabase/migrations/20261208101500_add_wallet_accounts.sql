-- Separate electronic wallets from bank accounts without changing historical journal entries.
create table if not exists public.wallet_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  wallet_code text not null,
  provider_code text not null default 'other',
  name_ar text not null,
  name_en text not null,
  wallet_number text,
  currency_code character(3) not null references public.currencies(code),
  gl_account_id uuid not null references public.chart_of_accounts(id),
  legacy_bank_account_id uuid unique references public.bank_accounts(id),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint wallet_accounts_code_nonempty check (length(trim(wallet_code)) > 0),
  constraint wallet_accounts_name_ar_nonempty check (length(trim(name_ar)) > 0),
  constraint wallet_accounts_name_en_nonempty check (length(trim(name_en)) > 0),
  constraint wallet_accounts_provider_nonempty check (length(trim(provider_code)) > 0),
  constraint wallet_accounts_branch_code_key unique (branch_id, wallet_code),
  constraint wallet_accounts_branch_gl_key unique (branch_id, gl_account_id)
);

create index if not exists wallet_accounts_branch_active_idx
  on public.wallet_accounts(branch_id, is_active, wallet_code);

alter table public.wallet_accounts enable row level security;
grant select, insert, update on public.wallet_accounts to authenticated;

drop policy if exists wallet_accounts_select on public.wallet_accounts;
create policy wallet_accounts_select on public.wallet_accounts
  for select to authenticated
  using (private.has_any_permission(array['treasury.view','treasury.manage'], branch_id));

drop policy if exists wallet_accounts_insert on public.wallet_accounts;
create policy wallet_accounts_insert on public.wallet_accounts
  for insert to authenticated
  with check (private.has_permission('settings.manage', branch_id));

drop policy if exists wallet_accounts_update on public.wallet_accounts;
create policy wallet_accounts_update on public.wallet_accounts
  for update to authenticated
  using (private.has_permission('settings.manage', branch_id))
  with check (private.has_permission('settings.manage', branch_id));

comment on table public.wallet_accounts is
  'Electronic wallet accounts. Each wallet has its own general-ledger account and is distinct from bank_accounts.';

-- Preserve existing Vodafone Cash and Samah wallet GL account IDs and balances.
insert into public.wallet_accounts (
  organization_id, branch_id, wallet_code, provider_code, name_ar, name_en,
  wallet_number, currency_code, gl_account_id, legacy_bank_account_id, is_active
)
select
  b.organization_id, ba.branch_id,
  case ba.bank_code
    when 'MGR-QA-VODAFONE' then 'WALLET-VODAFONE'
    when 'MGR-SAMAH-WALLET' then 'WALLET-SAMAH'
  end,
  case ba.bank_code
    when 'MGR-QA-VODAFONE' then 'vodafone_cash'
    when 'MGR-SAMAH-WALLET' then 'samah'
  end,
  ba.bank_name_ar, ba.bank_name_en,
  null,
  ba.currency_code, ba.gl_account_id, ba.id, ba.is_active
from public.bank_accounts ba
join public.branches b on b.id = ba.branch_id
where ba.bank_code in ('MGR-QA-VODAFONE','MGR-SAMAH-WALLET')
on conflict (branch_id, wallet_code) do update
set name_ar = excluded.name_ar,
    name_en = excluded.name_en,
    currency_code = excluded.currency_code,
    gl_account_id = excluded.gl_account_id,
    legacy_bank_account_id = excluded.legacy_bank_account_id;

-- Create a dedicated GL account for Mahmoud's wallet if it does not exist.
insert into public.chart_of_accounts (
  organization_id, account_code, name_ar, name_en, account_type,
  normal_balance, allow_posting, is_active, cash_flow_category
)
select
  b.organization_id, '112004', 'محفظة محمود', 'Mahmoud Wallet',
  'asset', 'debit', true, true, 'unclassified'
from public.bank_accounts ba
join public.branches b on b.id = ba.branch_id
where ba.bank_code = 'MGR-QA-CIB'
  and not exists (
    select 1 from public.chart_of_accounts coa
    where coa.organization_id = ba.organization_id and coa.account_code = '112004'
  );

insert into public.wallet_accounts (
  organization_id, branch_id, wallet_code, provider_code, name_ar, name_en,
  currency_code, gl_account_id, is_active
)
select
  b.organization_id, ba.branch_id, 'WALLET-MAHMOUD', 'internal',
  'محفظة محمود', 'Mahmoud Wallet', 'EGP', coa.id, true
from public.bank_accounts ba
join public.branches b on b.id = ba.branch_id
join public.chart_of_accounts coa
  on coa.organization_id = ba.organization_id and coa.account_code = '112004'
where ba.bank_code = 'MGR-QA-CIB'
on conflict (branch_id, wallet_code) do update
set name_ar = excluded.name_ar,
    name_en = excluded.name_en,
    currency_code = excluded.currency_code,
    gl_account_id = excluded.gl_account_id;
