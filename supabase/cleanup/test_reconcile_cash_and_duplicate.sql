-- Test-only: reverse the duplicate MGR-RV-77 receipt (605.00) and isolate the
-- remaining 170.00 cash difference in the 3900 suspense account. The duplicate
-- and the cash difference are import artifacts, not Manager source documents.
begin;

do $repair$
declare
  v_org uuid;
  v_branch uuid;
  v_user uuid;
  v_journal uuid;
  v_cash uuid;
  v_ap uuid;
  v_suspense uuid;
begin
  select id into v_org from public.organizations order by created_at limit 1;
  select id into v_branch from public.branches where organization_id = v_org order by created_at limit 1;
  select id into v_user from public.profiles where username = 'mahmoud.mongy' and is_active limit 1;
  if v_org is null or v_branch is null or v_user is null then
    raise exception 'Missing Test organization, branch, or import user';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated')::text, true);

  select id into v_cash from public.chart_of_accounts
   where organization_id = v_org and account_code = '1100' and is_active and allow_posting;
  select id into v_ap from public.chart_of_accounts
   where organization_id = v_org and account_code = '2100' and is_active and allow_posting;
  select id into v_suspense from public.chart_of_accounts
   where organization_id = v_org and account_code = '3900' and is_active and allow_posting;
  if v_cash is null or v_ap is null or v_suspense is null then
    raise exception 'Required cash, AP, or suspense account is missing';
  end if;

  if exists(select 1 from public.journals where branch_id = v_branch and journal_number = 'MGR-ADJ-DUP-RV-77') then
    raise exception 'MGR-ADJ-DUP-RV-77 already exists';
  end if;
  v_journal := private.create_journal_draft_impl(
    v_org, v_branch, 'MGR-ADJ-DUP-RV-77', '2026-12-23',
    'Reverse duplicate Manager receipt 77 (MGR-RV-77)',
    jsonb_build_array(
      jsonb_build_object('account_id', v_ap, 'debit', 605, 'credit', 0, 'currency_code', 'EGP', 'exchange_rate', 1, 'description', 'Reverse duplicate receipt 77'),
      jsonb_build_object('account_id', v_cash, 'debit', 0, 'credit', 605, 'currency_code', 'EGP', 'exchange_rate', 1, 'description', 'Reverse duplicate receipt 77')
    )
  );
  perform private.post_journal_impl(v_journal);

  if exists(select 1 from public.journals where branch_id = v_branch and journal_number = 'MGR-ADJ-CASH-170') then
    raise exception 'MGR-ADJ-CASH-170 already exists';
  end if;
  v_journal := private.create_journal_draft_impl(
    v_org, v_branch, 'MGR-ADJ-CASH-170', '2026-12-23',
    'Isolate residual Manager cash difference in suspense',
    jsonb_build_array(
      jsonb_build_object('account_id', v_suspense, 'debit', 170, 'credit', 0, 'currency_code', 'EGP', 'exchange_rate', 1, 'description', 'Manager cash reconciliation residual'),
      jsonb_build_object('account_id', v_cash, 'debit', 0, 'credit', 170, 'currency_code', 'EGP', 'exchange_rate', 1, 'description', 'Manager cash reconciliation residual')
    )
  );
  perform private.post_journal_impl(v_journal);
  raise notice 'Posted duplicate reversal and cash suspense adjustment';
end
$repair$;

do $verify$
declare
  v_debit numeric;
  v_credit numeric;
begin
  select round(sum(debit), 2), round(sum(credit), 2)
    into v_debit, v_credit
    from public.journal_lines jl
    join public.journals j on j.id = jl.journal_id
   where j.journal_number in ('MGR-ADJ-DUP-RV-77', 'MGR-ADJ-CASH-170')
     and j.status = 'posted';
  if v_debit <> 775 or v_credit <> 775 then
    raise exception 'Cash reconciliation journals unbalanced: debit %, credit %', v_debit, v_credit;
  end if;
  raise notice 'Verified cash reconciliation journals debit=% credit=%', v_debit, v_credit;
end
$verify$;

commit;
