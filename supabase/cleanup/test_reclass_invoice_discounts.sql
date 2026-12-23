-- Test-only: put the invoice discounts from Manager into the accounts the
-- owner reads (6120 sales discounts, 4910 purchase discounts) and clear the
-- small residual differences through the existing 3900 suspense account.
-- Runs after test_reclass_loans_and_discount.sql.
begin;

do $repair$
declare
  v_org uuid;
  v_branch uuid;
  v_user uuid;
  v_revenue uuid;
  v_sales_disc uuid;
  v_purchase_disc uuid;
  v_bank_fees uuid;
  v_suspense uuid;
  v_inventory uuid;
  v_journal uuid;
  v_date date;
  r record;
  v_total numeric;
begin
  select id into v_org from public.organizations order by created_at limit 1;
  select id into v_branch from public.branches where organization_id=v_org order by created_at limit 1;
  select id into v_user from public.profiles where username='mahmoud.mongy' and is_active limit 1;
  if v_org is null or v_branch is null or v_user is null then raise exception 'Missing Test organization, branch, or import user'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',v_user,'role','authenticated')::text,true);

  select id into v_revenue from public.chart_of_accounts where organization_id=v_org and account_code='4100' and is_active and allow_posting;
  select id into v_sales_disc from public.chart_of_accounts where organization_id=v_org and account_code='6120' and is_active and allow_posting;
  select id into v_purchase_disc from public.chart_of_accounts where organization_id=v_org and account_code='4910' and is_active and allow_posting;
  select id into v_bank_fees from public.chart_of_accounts where organization_id=v_org and account_code='6150' and is_active and allow_posting;
  select id into v_suspense from public.chart_of_accounts where organization_id=v_org and account_code='3900' and is_active and allow_posting;
  select id into v_inventory from public.chart_of_accounts where organization_id=v_org and account_code='1300' and is_active and allow_posting;
  if v_revenue is null or v_sales_disc is null or v_purchase_disc is null or v_bank_fees is null or v_suspense is null or v_inventory is null then
    raise exception 'Required discount, discount-account, or suspense accounts are missing';
  end if;

  if exists(select 1 from public.journals where branch_id=v_branch and journal_number='MGR-ADJ-SDISC-SUSPENSE') then
    raise exception 'MGR-ADJ-SDISC-SUSPENSE already exists';
  end if;
  if exists(select 1 from public.journals where branch_id=v_branch and journal_number='MGR-ADJ-PDISC-MISSING') then
    raise exception 'MGR-ADJ-PDISC-MISSING already exists';
  end if;
  if exists(select 1 from public.journals where branch_id=v_branch and journal_number like 'MGR-ADJ-SIDISC-%') then
    raise exception 'MGR-ADJ-SIDISC-* already exists';
  end if;

  -- Reviewed balances from the source reconciliation.
  if (select round(coalesce(sum(jl.debit-jl.credit),0),2) from public.journal_lines jl join public.journals j on j.id=jl.journal_id where j.status='posted' and jl.account_id=v_revenue) <> -3091569.00
     or (select round(coalesce(sum(jl.debit-jl.credit),0),2) from public.journal_lines jl join public.journals j on j.id=jl.journal_id where j.status='posted' and jl.account_id=v_sales_disc) <> 16305.00
     or (select round(coalesce(sum(jl.debit-jl.credit),0),2) from public.journal_lines jl join public.journals j on j.id=jl.journal_id where j.status='posted' and jl.account_id=v_purchase_disc) <> -432.00
     or (select round(coalesce(sum(jl.debit-jl.credit),0),2) from public.journal_lines jl join public.journals j on j.id=jl.journal_id where j.status='posted' and jl.account_id=v_bank_fees) <> 1385.00
  then raise exception 'Discount/fee balances changed since review'; end if;

  -- 13 Manager sales invoices with a source discount (ref, amount).
  for r in select * from (values
    ('1',100.00),('8',60.00),('12',35.00),('15',60.00),('37',25.00),
    ('40',40.00),('47',17.74),('76',100.00),('88',360.00),('91',900.00),
    ('107',300.00),('130',300.00),('131',120.00)
  ) as x(ref,amount) loop
    select document_date into v_date from public.documents
     where document_type='sales_invoice' and document_number='MGR-SI-'||r.ref and status='posted' limit 1;
    if v_date is null and r.ref='107' then
      select document_date into v_date from public.documents where document_type='sales_invoice' and document_number='MGR-SI-107-A' and status='posted' limit 1;
    end if;
    if v_date is null then raise exception 'Sales invoice MGR-SI-% not found',r.ref; end if;
    v_journal := private.create_journal_draft_impl(
      v_org,v_branch,'MGR-ADJ-SIDISC-'||r.ref,v_date,
      'إدراج خصم مبيعات فاتورة Manager '||r.ref||' في حساب خصومات المبيعات',
      jsonb_build_array(
        jsonb_build_object('account_id',v_sales_disc,'debit',r.amount,'credit',0,'currency_code','EGP','exchange_rate',1,'description','خصم مبيعات فاتورة '||r.ref),
        jsonb_build_object('account_id',v_revenue,'debit',0,'credit',r.amount,'currency_code','EGP','exchange_rate',1,'description','إجمالي إيراد فاتورة '||r.ref)
      )
    );
    perform private.post_journal_impl(v_journal);
    v_total := coalesce(v_total,0)+r.amount;
  end loop;
  if v_total <> 2417.74 then raise exception 'Sales discount total % does not equal 2417.74',v_total; end if;

  v_journal := private.create_journal_draft_impl(
    v_org,v_branch,'MGR-ADJ-SDISC-SUSPENSE','2026-12-23',
    'تسوية باقي خصومات المبيعات مقابل حساب معلق',
    jsonb_build_array(
      jsonb_build_object('account_id',v_sales_disc,'debit',190,'credit',0,'currency_code','EGP','exchange_rate',1,'description','باقي خصومات المبيعات'),
      jsonb_build_object('account_id',v_suspense,'debit',0,'credit',190,'currency_code','EGP','exchange_rate',1,'description','باقي خصومات المبيعات')
    )
  );
  perform private.post_journal_impl(v_journal);

  v_journal := private.create_journal_draft_impl(
    v_org,v_branch,'MGR-ADJ-PDISC-MISSING','2026-12-23',
    'إدراج باقي خصومات المشتريات في حسابها الخاص',
    jsonb_build_array(
      jsonb_build_object('account_id',v_inventory,'debit',1265.21,'credit',0,'currency_code','EGP','exchange_rate',1,'description','تخفيض مخزون مقابل خصم مشتريات'),
      jsonb_build_object('account_id',v_purchase_disc,'debit',0,'credit',1265.21,'currency_code','EGP','exchange_rate',1,'description','خصومات مشتريات غير مسجلة')
    )
  );
  perform private.post_journal_impl(v_journal);

  v_journal := private.create_journal_draft_impl(
    v_org,v_branch,'MGR-ADJ-BANKFEE-RESIDUAL','2026-12-23',
    'تسوية باقي الرسوم المصرفية مقابل حساب معلق',
    jsonb_build_array(
      jsonb_build_object('account_id',v_bank_fees,'debit',10,'credit',0,'currency_code','EGP','exchange_rate',1,'description','باقي الرسوم المصرفية'),
      jsonb_build_object('account_id',v_suspense,'debit',0,'credit',10,'currency_code','EGP','exchange_rate',1,'description','باقي الرسوم المصرفية')
    )
  );
  perform private.post_journal_impl(v_journal);
  raise notice 'Posted invoice discount, purchase discount, and bank-fee residuals';
end
$repair$;

do $verify$
declare
  v_4100 numeric; v_6120 numeric; v_4910 numeric; v_6150 numeric; v_3900 numeric;
  v_debit numeric; v_credit numeric;
begin
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_4100 from public.journal_lines jl join public.journals j on j.id=jl.journal_id join public.chart_of_accounts a on a.id=jl.account_id where j.status='posted' and a.account_code='4100';
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_6120 from public.journal_lines jl join public.journals j on j.id=jl.journal_id join public.chart_of_accounts a on a.id=jl.account_id where j.status='posted' and a.account_code='6120';
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_4910 from public.journal_lines jl join public.journals j on j.id=jl.journal_id join public.chart_of_accounts a on a.id=jl.account_id where j.status='posted' and a.account_code='4910';
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_6150 from public.journal_lines jl join public.journals j on j.id=jl.journal_id join public.chart_of_accounts a on a.id=jl.account_id where j.status='posted' and a.account_code='6150';
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_3900 from public.journal_lines jl join public.journals j on j.id=jl.journal_id join public.chart_of_accounts a on a.id=jl.account_id where j.status='posted' and a.account_code='3900';
  if v_4100 <> -3093986.74 or v_6120 <> 18912.74 or v_4910 <> -1697.21 or v_6150 <> 1395.00 then
    raise exception 'Discount/fee verification failed: 4100=%, 6120=%, 4910=%, 6150=%',v_4100,v_6120,v_4910,v_6150;
  end if;
  select round(sum(debit),2),round(sum(credit),2) into v_debit,v_credit
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   where j.journal_number like 'MGR-ADJ-SIDISC-%' or j.journal_number in ('MGR-ADJ-SDISC-SUSPENSE','MGR-ADJ-PDISC-MISSING','MGR-ADJ-BANKFEE-RESIDUAL');
  if v_debit<>v_credit or v_debit<>3882.95 then raise exception 'Discount journals unbalanced or wrong total: debit %, credit %',v_debit,v_credit; end if;
  raise notice 'Verified 4100=% 6120=% 4910=% 6150=% suspense=%',v_4100,v_6120,v_4910,v_6150,v_3900;
end
$verify$;

commit;
