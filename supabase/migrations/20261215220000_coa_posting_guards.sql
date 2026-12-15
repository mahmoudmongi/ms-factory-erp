-- Chart-of-accounts posting guards (from the 2026-12-15 COA review,
-- docs/COA_REVIEW_2026-12-15.md): the summary parents 1100 (Treasury) and
-- 1110 (Banks) incorrectly allow direct posting while their detail accounts
-- (111001/111002 cash boxes, 112001+ bank/wallet GLs) carry all activity.
-- Set allow_posting=false only where the account has no journal history, so
-- historical lines (none exist for these rows on QA/production data) can
-- never be affected. Reversible: set allow_posting=true for codes 1100/1110.

update public.chart_of_accounts a
set allow_posting = false
where a.account_code in ('1100', '1110')
  and a.allow_posting
  and not exists (
    select 1 from public.journal_lines jl where jl.account_id = a.id
  );
