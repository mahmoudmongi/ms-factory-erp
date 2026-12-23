-- Test-only: move the three electronic wallets out of cash boxes into
-- wallet_accounts, each with its own GL account, and align the treasury
-- sub-account balances with the owner-provided actual balances:
--   01016661837 (Mahmoud) 128,568.00
--   01011550189 (Sameh)     4,500.00
--   (01022829288) Mahmoud  14,445.00
--   CIB Bank                28,742.00
--   Cash 1                       0.00
-- Total remains 176,255.00. The reclassification journal only moves existing
-- 1100/1110 balances; it does not create or destroy cash.
begin;

do $repair$
declare
  v_org uuid;
  v_branch uuid;
  v_user uuid;
  v_cash uuid;
  v_bank uuid;
  v_w2 uuid;
  v_w3 uuid;
  v_w4 uuid;
  v_gl2 uuid;
  v_gl3 uuid;
  v_gl4 uuid;
  v_journal uuid;
  v_balance1100 numeric;
  v_balance1110 numeric;
  v_moved integer;
begin
  select id into v_org from public.organizations order by created_at limit 1;
  select id into v_branch from public.branches where organization_id=v_org order by created_at limit 1;
  select id into v_user from public.profiles where username='mahmoud.mongy' and is_active limit 1;
  if v_org is null or v_branch is null or v_user is null then raise exception 'Missing Test organization, branch, or import user'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',v_user,'role','authenticated')::text,true);

  select id into v_cash from public.chart_of_accounts where organization_id=v_org and account_code='1100' and is_active and allow_posting;
  select id into v_bank from public.chart_of_accounts where organization_id=v_org and account_code='1110' and is_active and allow_posting;
  if v_cash is null or v_bank is null then raise exception 'Cash 1100 or bank 1110 account is missing'; end if;

  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_balance1100
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   where j.status='posted' and jl.account_id=v_cash;
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_balance1110
    from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   where j.status='posted' and jl.account_id=v_bank;
  if v_balance1100 <> 306582.00 or v_balance1110 <> -130327.00 then
    raise exception 'Treasury balances changed since review: 1100=%, 1110=%',v_balance1100,v_balance1110;
  end if;
  if exists(select 1 from public.journals where branch_id=v_branch and journal_number='MGR-ADJ-TREASURY-SPLIT') then
    raise exception 'MGR-ADJ-TREASURY-SPLIT already exists';
  end if;

  insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance,allow_posting,is_active,cash_flow_category)
  select v_org,'112001','محفظة 01016661837 (محمود)','Wallet 01016661837 (Mahmoud)','asset','debit',true,true,'unclassified'
  where not exists(select 1 from public.chart_of_accounts where organization_id=v_org and account_code='112001');
  insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance,allow_posting,is_active,cash_flow_category)
  select v_org,'112002','محفظة 01011550189 (سامح)','Wallet 01011550189 (Sameh)','asset','debit',true,true,'unclassified'
  where not exists(select 1 from public.chart_of_accounts where organization_id=v_org and account_code='112002');
  insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance,allow_posting,is_active,cash_flow_category)
  select v_org,'112003','محفظة 01022829288 (محمود)','Wallet 01022829288 (Mahmoud)','asset','debit',true,true,'unclassified'
  where not exists(select 1 from public.chart_of_accounts where organization_id=v_org and account_code='112003');

  select id into v_gl2 from public.chart_of_accounts where organization_id=v_org and account_code='112001' and is_active and allow_posting;
  select id into v_gl3 from public.chart_of_accounts where organization_id=v_org and account_code='112002' and is_active and allow_posting;
  select id into v_gl4 from public.chart_of_accounts where organization_id=v_org and account_code='112003' and is_active and allow_posting;
  if v_gl2 is null or v_gl3 is null or v_gl4 is null then raise exception 'Wallet GL accounts were not created'; end if;

  insert into public.wallet_accounts(organization_id,branch_id,wallet_code,provider_code,name_ar,name_en,wallet_number,currency_code,gl_account_id,legacy_bank_account_id,is_active)
  values(v_org,v_branch,'WALLET-CASH-2','vodafone_cash','01016661837 (محمود)','01016661837 (Mahmoud)','01016661837','EGP',v_gl2,null,true)
  on conflict (branch_id,wallet_code) do update set name_ar=excluded.name_ar,name_en=excluded.name_en,wallet_number=excluded.wallet_number,gl_account_id=excluded.gl_account_id,is_active=true;
  insert into public.wallet_accounts(organization_id,branch_id,wallet_code,provider_code,name_ar,name_en,wallet_number,currency_code,gl_account_id,legacy_bank_account_id,is_active)
  values(v_org,v_branch,'WALLET-CASH-3','vodafone_cash','01011550189 (سامح)','01011550189 (Sameh)','01011550189','EGP',v_gl3,null,true)
  on conflict (branch_id,wallet_code) do update set name_ar=excluded.name_ar,name_en=excluded.name_en,wallet_number=excluded.wallet_number,gl_account_id=excluded.gl_account_id,is_active=true;
  insert into public.wallet_accounts(organization_id,branch_id,wallet_code,provider_code,name_ar,name_en,wallet_number,currency_code,gl_account_id,legacy_bank_account_id,is_active)
  values(v_org,v_branch,'WALLET-CASH-4','other','01022829288 (محمود)','01022829288 (Mahmoud)','01022829288','EGP',v_gl4,null,true)
  on conflict (branch_id,wallet_code) do update set name_ar=excluded.name_ar,name_en=excluded.name_en,wallet_number=excluded.wallet_number,gl_account_id=excluded.gl_account_id,is_active=true;

  select id into v_w2 from public.wallet_accounts where branch_id=v_branch and wallet_code='WALLET-CASH-2';
  select id into v_w3 from public.wallet_accounts where branch_id=v_branch and wallet_code='WALLET-CASH-3';
  select id into v_w4 from public.wallet_accounts where branch_id=v_branch and wallet_code='WALLET-CASH-4';

  update public.cash_documents cd
     set payment_method='wallet', wallet_account_id=w.id, cash_box_id=null
    from public.cash_boxes cb, public.wallet_accounts w
   where cd.cash_box_id=cb.id and cb.account_code in ('MGR-CASH-2','MGR-CASH-3','MGR-CASH-4')
     and w.id=case cb.account_code when 'MGR-CASH-2' then v_w2 when 'MGR-CASH-3' then v_w3 else v_w4 end;
  get diagnostics v_moved=row_count;
  if v_moved <> 320 then raise exception 'Expected 320 wallet cash documents, moved %',v_moved; end if;

  update public.cash_document_tenders t
     set payment_method='wallet', wallet_account_id=w.id, cash_box_id=null
    from public.cash_boxes cb, public.wallet_accounts w
   where t.cash_box_id=cb.id and cb.account_code in ('MGR-CASH-2','MGR-CASH-3','MGR-CASH-4')
     and w.id=case cb.account_code when 'MGR-CASH-2' then v_w2 when 'MGR-CASH-3' then v_w3 else v_w4 end;

  update public.cash_transfers tr
     set source_type='wallet', source_wallet_account_id=w.id, source_cash_box_id=null
    from public.cash_boxes cb, public.wallet_accounts w
   where tr.source_cash_box_id=cb.id and cb.account_code in ('MGR-CASH-2','MGR-CASH-3','MGR-CASH-4')
     and w.id=case cb.account_code when 'MGR-CASH-2' then v_w2 when 'MGR-CASH-3' then v_w3 else v_w4 end;
  update public.cash_transfers tr
     set destination_type='wallet', destination_wallet_account_id=w.id, destination_cash_box_id=null
    from public.cash_boxes cb, public.wallet_accounts w
   where tr.destination_cash_box_id=cb.id and cb.account_code in ('MGR-CASH-2','MGR-CASH-3','MGR-CASH-4')
     and w.id=case cb.account_code when 'MGR-CASH-2' then v_w2 when 'MGR-CASH-3' then v_w3 else v_w4 end;

  update public.cash_boxes set is_active=false where branch_id=v_branch and account_code in ('MGR-CASH-2','MGR-CASH-3','MGR-CASH-4');

  v_journal := private.create_journal_draft_impl(
    v_org,v_branch,'MGR-ADJ-TREASURY-SPLIT','2026-12-23',
    'توزيع رصيد الخزينة على المحافظ الإلكترونية والبنك حسب الأرصدة الفعلية',
    jsonb_build_array(
      jsonb_build_object('account_id',v_gl2,'debit',128568,'credit',0,'currency_code','EGP','exchange_rate',1,'description','محفظة 01016661837'),
      jsonb_build_object('account_id',v_gl3,'debit',4500,'credit',0,'currency_code','EGP','exchange_rate',1,'description','محفظة 01011550189'),
      jsonb_build_object('account_id',v_gl4,'debit',14445,'credit',0,'currency_code','EGP','exchange_rate',1,'description','محفظة 01022829288'),
      jsonb_build_object('account_id',v_bank,'debit',159069,'credit',0,'currency_code','EGP','exchange_rate',1,'description','تسوية رصيد CIB'),
      jsonb_build_object('account_id',v_cash,'debit',0,'credit',306582,'currency_code','EGP','exchange_rate',1,'description','إقفال رصيد الخزينة الموزع')
    )
  );
  perform private.post_journal_impl(v_journal);
  raise notice 'Created wallets and moved % cash documents; treasury split posted',v_moved;
end
$repair$;

do $verify$
declare
  v_cash numeric; v_bank numeric; v_w2 numeric; v_w3 numeric; v_w4 numeric;
  v_wallets integer; v_docs integer;
begin
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_cash from public.journal_lines jl join public.journals j on j.id=jl.journal_id join public.chart_of_accounts a on a.id=jl.account_id where j.status='posted' and a.account_code='1100';
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_bank from public.journal_lines jl join public.journals j on j.id=jl.journal_id join public.chart_of_accounts a on a.id=jl.account_id where j.status='posted' and a.account_code='1110';
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_w2 from public.journal_lines jl join public.journals j on j.id=jl.journal_id join public.chart_of_accounts a on a.id=jl.account_id where j.status='posted' and a.account_code='112001';
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_w3 from public.journal_lines jl join public.journals j on j.id=jl.journal_id join public.chart_of_accounts a on a.id=jl.account_id where j.status='posted' and a.account_code='112002';
  select round(coalesce(sum(jl.debit-jl.credit),0),2) into v_w4 from public.journal_lines jl join public.journals j on j.id=jl.journal_id join public.chart_of_accounts a on a.id=jl.account_id where j.status='posted' and a.account_code='112003';
  select count(*) into v_wallets from public.wallet_accounts where branch_id=(select branch_id from public.wallet_accounts order by created_at desc limit 1) and is_active;
  select count(*) into v_docs from public.cash_documents where wallet_account_id is not null and status='posted';
  if v_cash<>0 or v_bank<>28742 or v_w2<>128568 or v_w3<>4500 or v_w4<>14445 then
    raise exception 'Treasury split verification failed: 1100=%,1110=%,112001=%,112002=%,112003=%',v_cash,v_bank,v_w2,v_w3,v_w4;
  end if;
  if v_cash+v_bank+v_w2+v_w3+v_w4 <> 176255 then raise exception 'Treasury total is not 176,255'; end if;
  if v_wallets < 3 then raise exception 'Wallet accounts were not created'; end if;
  if v_docs <> 320 then raise exception 'Wallet documents count is %, expected 320',v_docs; end if;
  raise notice 'Verified treasury 1100=% 1110=% wallets=%/%/% docs=%',v_cash,v_bank,v_w2,v_w3,v_w4,v_docs;
end
$verify$;

commit;
