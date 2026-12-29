-- Corrections approved by the owner on 2026-12-29 after reconciling
-- «معاملات manager 29-12-2026.xlsx» with production data.
-- Scope: amounts only (no stock effect), explicit reversing/correcting journals,
-- plus the two presentation fixes (note dates, manufacturing-cost labels).
-- Idempotent: every block skips work that already exists, and no-ops when the
-- source document is absent (the PGlite replay has no Manager documents).

do $mgr_recon$
declare
  v_j uuid;
  v_party uuid;
  v_org uuid;
  v_branch uuid;
  v_date date;
  v_wallet_account text;
  r record;
begin
  -- 1) + 2) amount corrections, one balancing journal per document.
  for r in
    select * from (values
      -- doc number,             debit account, credit account, amount,  note
      ('MGR-PI-18',  '2100', '1330', 49.99,   'تخفيض قيمة فاتورة مشتريات 18 لمطابقة Manager'),
      ('MGR-PI-23',  '2100', '1330', 300.21,  'تخفيض قيمة فاتورة مشتريات 23 لمطابقة Manager'),
      ('MGR-PI-64',  '2100', '1330', 600.00,  'تخفيض قيمة فاتورة مشتريات 64 لمطابقة Manager'),
      ('MGR-PI-72',  '2100', '1330', 40.00,   'تخفيض قيمة فاتورة مشتريات 72 لمطابقة Manager'),
      ('MGR-PI-88',  '2100', '1330', 25.00,   'تخفيض قيمة فاتورة مشتريات 88 لمطابقة Manager'),
      ('MGR-PI-99',  '2100', '1330', 50.00,   'تخفيض قيمة فاتورة مشتريات 99 لمطابقة Manager'),
      ('MGR-PI-121', '2100', '1330', 200.00,  'تخفيض قيمة فاتورة مشتريات 121 لمطابقة Manager'),
      ('MGR-PI-101', '7110', '2100', 3470.00, 'إثبات نثريات إنتاج فاتورة مشتريات 101 الناقصة لمطابقة Manager'),
      ('MGR-SI-146', '1200', '4100', 20.00,   'زيادة قيمة فاتورة مبيعات 146 لمطابقة Manager'),
      ('MGR-SI-147', '1200', '4100', 20.00,   'زيادة قيمة فاتورة مبيعات 147 لمطابقة Manager')
    ) as t(doc_number, dr_account, cr_account, amount, note)
  loop
    select d.party_id, d.document_date, d.organization_id, d.branch_id
      into v_party, v_date, v_org, v_branch
      from public.documents d where d.document_number = r.doc_number;

    if v_date is null then
      continue;
    end if;

    if exists (select 1 from public.journals j
                where j.journal_number = 'MGR-ADJ-RECON-' || r.doc_number) then
      continue;
    end if;

    insert into public.journals (organization_id, branch_id, journal_number, journal_date,
                                 description, status, posted_at, is_manual_entry)
    values (v_org, v_branch, 'MGR-ADJ-RECON-' || r.doc_number, v_date,
            r.note || ' (' || r.doc_number || ')', 'posted', now(), true)
    returning id into v_j;

    insert into public.journal_lines (journal_id, account_code, debit, credit, party_id, description, currency_code, exchange_rate)
    values (v_j, r.dr_account, r.amount, 0,
            case when r.dr_account in ('1200','2100') then v_party end,
            r.note, 'EGP', 1),
           (v_j, r.cr_account, 0, r.amount,
            case when r.cr_account in ('1200','2100') then v_party end,
            r.note, 'EGP', 1);

    v_party := null; v_date := null;
  end loop;

  -- 4) missing journal: transfer of 2,000 to سامح's loan account (2026-09-02).
  if exists (select 1 from public.branches) and not exists (
       select 1 from public.journals where journal_number = 'MGR-ADJ-RECON-SAMAH-2000') then
    select a.account_code into v_wallet_account
      from public.wallet_accounts w
      join public.chart_of_accounts a on a.id = w.gl_account_id
     where w.name_ar = '01016661837 (محمود)' limit 1;

    select j.organization_id, j.branch_id into v_org, v_branch
      from public.journals j where j.journal_number = 'MGR-MJ-002' limit 1;

    if v_wallet_account is not null and v_org is not null then
      insert into public.journals (organization_id, branch_id, journal_number, journal_date,
                                   description, status, posted_at, is_manual_entry)
      values (v_org, v_branch, 'MGR-ADJ-RECON-SAMAH-2000', date '2026-09-02',
              'إثبات تحويل 2,000 من محفظة محمود على قرض سامح — مفقود من قيد 2026-09-02 (مطابقة Manager)',
              'posted', now(), true)
      returning id into v_j;

      insert into public.journal_lines (journal_id, account_code, debit, credit, description, currency_code, exchange_rate)
      values (v_j, '1231', 2000, 0, 'قرض سامح', 'EGP', 1),
             (v_j, v_wallet_account, 0, 2000, 'محفظة محمود', 'EGP', 1);
    end if;
  end if;

  -- 5) note dates aligned with Manager (posted documents: date-only correction).
  perform set_config('erp.allow_posted_edit', 'on', true);

  update public.sales_returns set return_date = date '2026-07-19'
   where return_number = 'MGR-SR-3' and return_date <> date '2026-07-19';
  update public.sales_returns set return_date = date '2026-10-22'
   where return_number in ('MGR-SR-8A','MGR-SR-8B') and return_date <> date '2026-10-22';
  update public.sales_returns set return_date = date '2026-12-14'
   where return_number = 'MGR-SR-9' and return_date <> date '2026-12-14';
  update public.purchase_returns set return_date = date '2025-05-10'
   where return_number = 'MGR-PR-2' and return_date <> date '2025-05-10';
  update public.purchase_returns set return_date = date '2026-03-19'
   where return_number = 'MGR-PR-5' and return_date <> date '2026-03-19';

  update public.journals set journal_date = date '2026-07-19'
   where journal_number in ('MGR-MJ-CN-3','MGR-MJ-CN2-3');
  update public.journals set journal_date = date '2026-10-22'
   where journal_number in ('MGR-MJ-CN-8','MGR-MJ-CN2-8');
  update public.journals set journal_date = date '2026-12-14'
   where journal_number in ('MGR-MJ-CN-9','MGR-MJ-CN2-9');
  update public.journals set journal_date = date '2025-05-10'
   where journal_number in ('MGR-MJ-DN-2','MGR-MJ-DN2-2');
  update public.journals set journal_date = date '2026-03-19'
   where journal_number in ('MGR-MJ-DN-5','MGR-MJ-DN2-5');

  -- 6) owner classification: these 27 service journals are third-party
  --    manufacturing costs (تصنيع لدى الغير), not goods purchases.
  update public.journals
     set description = replace(description, 'Manager service invoice', 'تكاليف تصنيع لدى الغير — فاتورة')
   where journal_number like 'MGR-MJ-SVC-%'
     and description like 'Manager service invoice%';

  perform set_config('erp.allow_posted_edit', 'off', true);
end
$mgr_recon$;

-- Document-level nets aligned with Manager (the ledger correction above is the
-- single owner of the accounting effect; this only makes the document show the
-- Manager amount, using the header discount field, which does not re-post).
do $mgr_recon_docs$
declare
  r record;
  v_net numeric;
  v_disc numeric;
begin
  for r in
    select * from (values
      ('MGR-PI-18',  1310.00), ('MGR-PI-23', 6400.00), ('MGR-PI-64', 31320.00),
      ('MGR-PI-72', 40000.00), ('MGR-PI-88', 68000.00), ('MGR-PI-99', 35600.00),
      ('MGR-PI-121', 3100.00), ('MGR-SI-146', 6720.00), ('MGR-SI-147', 6720.00)
    ) as t(document_number, target_net)
  loop
    select coalesce(sum(l.line_total), 0) - d.header_discount_amount
      into v_net
      from public.documents d
      left join public.document_lines l on l.document_id = d.id
     where d.document_number = r.document_number
     group by d.id, d.header_discount_amount;

    continue when v_net is null or abs(v_net - r.target_net) <= 0.01;

    select d.header_discount_amount + (v_net - r.target_net) into v_disc
      from public.documents d where d.document_number = r.document_number;

    continue when v_disc < 0;

    update public.documents set header_discount_amount = round(v_disc, 2)
     where document_number = r.document_number;

    v_net := null; v_disc := null;
  end loop;
end
$mgr_recon_docs$;
