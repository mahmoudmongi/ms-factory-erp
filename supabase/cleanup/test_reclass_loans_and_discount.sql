-- Test-only: apply the loan settlement and purchase-discount directions from
-- قيود محاسبية.xlsx. The imported "FIX" journals moved Samah/Mahmoud loan
-- credits to 2300 and one purchase discount debit to 6150; this reclassifies
-- those amounts without touching the original posted journals.
begin;

do $repair$
declare
  v_org uuid;
  v_branch uuid;
  v_user uuid;
  v_journal uuid;
  v_samah uuid;
  v_mahmoud uuid;
  v_loan uuid;
  v_pdisc uuid;
  v_fees uuid;
  v_b1260 numeric;
  v_b1270 numeric;
  v_b2300 numeric;
  v_b4910 numeric;
  v_b6150 numeric;
begin
  select id into v_org from public.organizations order by created_at limit 1;
  select id into v_branch from public.branches where organization_id = v_org order by created_at limit 1;
  select id into v_user from public.profiles where username = 'mahmoud.mongy' and is_active limit 1;
  if v_org is null or v_branch is null or v_user is null then
    raise exception 'Missing Test organization, branch, or import user';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated')::text, true);

  select id into v_samah from public.chart_of_accounts where organization_id=v_org and account_code='1260' and is_active and allow_posting;
  select id into v_mahmoud from public.chart_of_accounts where organization_id=v_org and account_code='1270' and is_active and allow_posting;
  select id into v_loan from public.chart_of_accounts where organization_id=v_org and account_code='2300' and is_active and allow_posting;
  select id into v_pdisc from public.chart_of_accounts where organization_id=v_org and account_code='4910' and is_active and allow_posting;
  select id into v_fees from public.chart_of_accounts where organization_id=v_org and account_code='6150' and is_active and allow_posting;
  if v_samah is null or v_mahmoud is null or v_loan is null or v_pdisc is null or v_fees is null then
    raise exception 'Required loan/discount/fee accounts are missing';
  end if;

  if exists(select 1 from public.journals where branch_id=v_branch and journal_number='MGR-ADJ-LOANS-SHEET') then
    raise exception 'MGR-ADJ-LOANS-SHEET already exists';
  end if;
  if exists(select 1 from public.journals where branch_id=v_branch and journal_number='MGR-ADJ-PDISC-FIX') then
    raise exception 'MGR-ADJ-PDISC-FIX already exists';
  end if;

  -- Guard against concurrent changes: the imported balances this correction
  -- was reviewed against must still be present.
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_b1260
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   where j.status='posted' and jl.account_id=v_samah;
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_b1270
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   where j.status='posted' and jl.account_id=v_mahmoud;
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_b2300
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   where j.status='posted' and jl.account_id=v_loan;
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_b4910
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   where j.status='posted' and jl.account_id=v_pdisc;
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_b6150
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   where j.status='posted' and jl.account_id=v_fees;
  if v_b1260 <> 68950.00 or v_b1270 <> 74310.00 or v_b2300 <> -131400.00 or v_b4910 <> -552.00 or v_b6150 <> 1505.00 then
    raise exception 'Balances changed since review: 1260=%, 1270=%, 2300=%, 4910=%, 6150=%', v_b1260, v_b1270, v_b2300, v_b4910, v_b6150;
  end if;

  v_journal := private.create_journal_draft_impl(
    v_org, v_branch, 'MGR-ADJ-LOANS-SHEET', '2026-12-23',
    'إدراج تسويات القروض حسب قيود محاسبية: سامح ومحمود والقرض',
    jsonb_build_array(
      jsonb_build_object('account_id', v_loan, 'debit', 131400, 'credit', 0, 'currency_code', 'EGP', 'exchange_rate', 1, 'description', 'إعادة تصنيف أرصدة القروض إلى حساباتها'),
      jsonb_build_object('account_id', v_samah, 'debit', 0, 'credit', 57790, 'currency_code', 'EGP', 'exchange_rate', 1, 'description', 'تسوية قرض سامح'),
      jsonb_build_object('account_id', v_mahmoud, 'debit', 0, 'credit', 73610, 'currency_code', 'EGP', 'exchange_rate', 1, 'description', 'تسوية قرض محمود')
    )
  );
  perform private.post_journal_impl(v_journal);

  v_journal := private.create_journal_draft_impl(
    v_org, v_branch, 'MGR-ADJ-PDISC-FIX', '2026-08-24',
    'إعادة تصنيف خصم مشتريات من الرسوم المصرفية حسب قيود محاسبية',
    jsonb_build_array(
      jsonb_build_object('account_id', v_pdisc, 'debit', 120, 'credit', 0, 'currency_code', 'EGP', 'exchange_rate', 1, 'description', 'خصم مشتريات 24/08/2026'),
      jsonb_build_object('account_id', v_fees, 'debit', 0, 'credit', 120, 'currency_code', 'EGP', 'exchange_rate', 1, 'description', 'عكس تصنيف خصم مشتريات من الرسوم')
    )
  );
  perform private.post_journal_impl(v_journal);
  raise notice 'Posted loan reclassification and purchase-discount correction';
end
$repair$;

do $verify$
declare
  v_b1260 numeric;
  v_b1270 numeric;
  v_b2300 numeric;
  v_b4910 numeric;
  v_b6150 numeric;
  v_debit numeric;
  v_credit numeric;
begin
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_b1260
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   join public.chart_of_accounts a on a.id=jl.account_id
   where j.status='posted' and a.account_code='1260';
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_b1270
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   join public.chart_of_accounts a on a.id=jl.account_id
   where j.status='posted' and a.account_code='1270';
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_b2300
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   join public.chart_of_accounts a on a.id=jl.account_id
   where j.status='posted' and a.account_code='2300';
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_b4910
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   join public.chart_of_accounts a on a.id=jl.account_id
   where j.status='posted' and a.account_code='4910';
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_b6150
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   join public.chart_of_accounts a on a.id=jl.account_id
   where j.status='posted' and a.account_code='6150';
  if v_b1260 <> 11160.00 or v_b1270 <> 700.00 or v_b2300 <> 0.00 then
    raise exception 'Loan reclassification verification failed: 1260=%, 1270=%, 2300=%', v_b1260, v_b1270, v_b2300;
  end if;
  select round(sum(debit),2), round(sum(credit),2) into v_debit, v_credit
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   where j.journal_number in ('MGR-ADJ-LOANS-SHEET','MGR-ADJ-PDISC-FIX') and j.status='posted';
  if v_debit <> v_credit or v_debit <> 131520.00 then
    raise exception 'Reclassification journals unbalanced: debit %, credit %', v_debit, v_credit;
  end if;
  raise notice 'Verified loans 1260=% 1270=% 2300=% and discount/fee 4910=% 6150=%', v_b1260, v_b1270, v_b2300, v_b4910, v_b6150;
end
$verify$;

commit;
