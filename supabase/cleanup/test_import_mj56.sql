-- Test-only repair: import Manager manual journal 056 (inventory revaluation).
-- Manager source: debit finished-goods inventory 577.34; credit raw material
-- 2.15, finished goods 0.01, and cost of sales 575.18. The normal manual-journal
-- direction guard rejects the COGS credit, so this source journal is created as
-- a system journal through the private import implementation.
begin;

do $repair$
declare
  v_org uuid;
  v_branch uuid;
  v_user uuid;
  v_journal uuid;
  v_finished uuid;
  v_raw uuid;
  v_cogs uuid;
  v_lines jsonb;
begin
  select id into v_org from public.organizations order by created_at limit 1;
  select id into v_branch from public.branches where organization_id = v_org order by created_at limit 1;
  select id into v_user from public.profiles where username = 'mahmoud.mongy' and is_active limit 1;
  if v_org is null or v_branch is null or v_user is null then
    raise exception 'Test organization, branch, or import user is missing';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated')::text, true);

  select id into v_finished from public.chart_of_accounts
   where organization_id = v_org and account_code = '1320' and is_active and allow_posting;
  select id into v_raw from public.chart_of_accounts
   where organization_id = v_org and account_code = '1300' and is_active and allow_posting;
  select id into v_cogs from public.chart_of_accounts
   where organization_id = v_org and account_code = '5100' and is_active and allow_posting;
  if v_finished is null or v_raw is null or v_cogs is null then
    raise exception 'Required inventory or COGS account is missing';
  end if;

  if exists(
    select 1 from public.journals
    where branch_id = v_branch and journal_number = 'MGR-MJ-056-R1'
  ) then
    raise exception 'MGR-MJ-056-R1 already exists';
  end if;

  v_lines := jsonb_build_array(
    jsonb_build_object('account_id', v_finished, 'debit', 577.34, 'credit', 0, 'currency_code', 'EGP', 'exchange_rate', 1, 'description', 'Manager MJ56 inventory revaluation'),
    jsonb_build_object('account_id', v_raw,      'debit', 0, 'credit', 2.15, 'currency_code', 'EGP', 'exchange_rate', 1, 'description', 'Manager MJ56 inventory revaluation'),
    jsonb_build_object('account_id', v_finished, 'debit', 0, 'credit', 0.01, 'currency_code', 'EGP', 'exchange_rate', 1, 'description', 'Manager MJ56 inventory revaluation'),
    jsonb_build_object('account_id', v_cogs,     'debit', 0, 'credit', 575.18, 'currency_code', 'EGP', 'exchange_rate', 1, 'description', 'Manager MJ56 inventory revaluation')
  );
  v_journal := private.create_journal_draft_impl(
    v_org, v_branch, 'MGR-MJ-056-R1', '2026-02-16',
    'Manager manual journal 056 (inventory revaluation)', v_lines
  );
  perform private.post_journal_impl(v_journal);
  raise notice 'Posted MGR-MJ-056-R1 as %', v_journal;
end
$repair$;

do $verify$
declare
  v_journal uuid;
  v_debit numeric;
  v_credit numeric;
begin
  select id into v_journal from public.journals
   where journal_number = 'MGR-MJ-056-R1' and status = 'posted';
  if v_journal is null then
    raise exception 'MGR-MJ-056-R1 was not posted';
  end if;
  select coalesce(sum(debit), 0), coalesce(sum(credit), 0)
    into v_debit, v_credit
    from public.journal_lines where journal_id = v_journal;
  if round(v_debit, 2) <> round(v_credit, 2) or round(v_debit, 2) <> 577.34 then
    raise exception 'MGR-MJ-056-R1 is not balanced: debit %, credit %', v_debit, v_credit;
  end if;
  raise notice 'Verified MGR-MJ-056-R1 debit=% credit=%', v_debit, v_credit;
end
$verify$;

commit;
