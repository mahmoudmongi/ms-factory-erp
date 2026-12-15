-- Remove the legacy bank row WALLET_LEGACY ("فودافون كاش" inactive).
-- Verified on QA before writing: zero cash documents, transfers,
-- reconciliations, opening balances, wallet links and GL journal lines;
-- it is the sole bank on GL account 112002. The owner works through the
-- electronic wallets (WALLET_MAHMOUD / WALLET_SAMAH bank aliases stay,
-- untouched and active).
-- The GL account is deactivated rather than deleted so chart numbering
-- and structure are preserved (reversible: set is_active=true again).
-- Both statements are guarded so they can never fire on a row that gained
-- references after review. Reversible for the bank row only from backup;
-- deleting it is the point of this migration.

delete from public.bank_accounts ba
where ba.bank_code = 'WALLET_LEGACY'
  and not ba.is_active
  and not exists (select 1 from public.cash_documents cd where cd.bank_account_id = ba.id)
  and not exists (select 1 from public.cash_transfers ct where ct.source_bank_account_id = ba.id or ct.destination_bank_account_id = ba.id)
  and not exists (select 1 from public.bank_reconciliations br where br.bank_account_id = ba.id)
  and not exists (select 1 from public.treasury_opening_balances tob where tob.bank_account_id = ba.id)
  and not exists (select 1 from public.wallet_accounts wa where wa.legacy_bank_account_id = ba.id);

update public.chart_of_accounts ca
set is_active = false
where ca.account_code = '112002'
  and ca.is_active
  and not exists (select 1 from public.journal_lines jl where jl.account_id = ca.id)
  and not exists (select 1 from public.bank_accounts ba where ba.gl_account_id = ca.id)
  and not exists (select 1 from public.wallet_accounts wa where wa.gl_account_id = ca.id)
  and not exists (select 1 from public.cash_boxes cb where cb.gl_account_id = ca.id);
