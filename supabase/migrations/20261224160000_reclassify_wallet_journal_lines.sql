-- Move posted wallet voucher control lines from the legacy cash/bank ledger
-- accounts to the dedicated wallet GL account.
--
-- Wallet cash documents were migrated to wallet_accounts, but their already
-- posted journals still carry the old treasury control line (1100/1110 or a
-- legacy wallet account). The document row points at the new wallet, while the
-- ledger still shows the amount under Cash/Bank, so the wallet balance misses
-- the old activity. This is a pure reclassification: debit/credit, dates,
-- journal numbers and counterparty lines are untouched.
--
-- Idempotent: after the first run the control line already points at
-- wallet_accounts.gl_account_id, so the target set is empty. Only posted
-- documents and posted journals are considered.

with targets as (
  select
    jl.id as line_id,
    cd.id as cash_document_id,
    cd.organization_id,
    cd.branch_id,
    jl.journal_id,
    old_coa.account_code as old_account_code,
    wa.wallet_code,
    wa.gl_account_id as new_account_id,
    new_coa.account_code as new_account_code
  from public.cash_documents cd
  join public.journals j
    on j.id = cd.journal_id
   and j.status = 'posted'
  join public.wallet_accounts wa
    on wa.id = cd.wallet_account_id
   and wa.gl_account_id is not null
  join public.chart_of_accounts new_coa
    on new_coa.id = wa.gl_account_id
  join public.journal_lines jl
    on jl.journal_id = cd.journal_id
  join public.chart_of_accounts old_coa
    on old_coa.id = jl.account_id
  where cd.status = 'posted'
    and cd.wallet_account_id is not null
    and jl.account_id <> wa.gl_account_id
    and (
      old_coa.account_code in ('1100', '1110')
      or old_coa.account_code like '1120%'
      or exists (
        select 1 from public.cash_boxes cb
        where cb.gl_account_id = jl.account_id
      )
      or exists (
        select 1 from public.bank_accounts ba
        where ba.gl_account_id = jl.account_id
      )
      or exists (
        select 1 from public.wallet_accounts old_wa
        where old_wa.gl_account_id = jl.account_id
      )
    )
),
updated as (
  update public.journal_lines jl
  set account_id = t.new_account_id,
      account_code = t.new_account_code
  from targets t
  where jl.id = t.line_id
  returning jl.id as line_id
)
insert into public.audit_log(
  organization_id,
  branch_id,
  actor_id,
  action,
  entity_type,
  entity_id,
  before_data,
  after_data
)
select
  t.organization_id,
  t.branch_id,
  null,
  'wallet.journal_reclassified',
  'cash_documents',
  t.cash_document_id,
  jsonb_build_object('account_code', t.old_account_code),
  jsonb_build_object(
    'account_code', t.new_account_code,
    'wallet_code', t.wallet_code,
    'line_count', count(*)
  )
from updated u
join targets t on t.line_id = u.line_id
group by
  t.organization_id,
  t.branch_id,
  t.cash_document_id,
  t.old_account_code,
  t.new_account_code,
  t.wallet_code;
