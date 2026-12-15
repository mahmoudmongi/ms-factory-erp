-- Retire the legacy bank code 'WALLET'.
-- The active wallet already carries the requested code: wallet_accounts
-- WALLET_MAHMOUD (vodafone) plus its active bank alias WALLET_MAHMOUD in the
-- same branch, so the inactive legacy bank row coded 'WALLET' cannot be
-- renamed to WALLET_MAHMOUD (unique(branch_id, bank_code)). It is renamed
-- to WALLET_LEGACY instead: no 'WALLET' code remains anywhere, historical
-- cash documents keep pointing at the same row by id, and the active wallet
-- keeps the exact requested code WALLET_MAHMOUD.
-- Reversible: update bank_accounts set bank_code='WALLET'
--             where bank_code='WALLET_LEGACY' and not is_active;

update public.bank_accounts
set bank_code = 'WALLET_LEGACY'
where bank_code = 'WALLET'
  and not is_active
  and not exists (
    select 1 from public.bank_accounts other
    where other.branch_id = bank_accounts.branch_id
      and other.bank_code = 'WALLET_LEGACY'
  );
