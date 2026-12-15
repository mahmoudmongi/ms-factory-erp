-- Manager.io reconciliation adjustments (QA data correction, owner-approved):
-- aligns ERP balances to the Manager books at the 2026-12-09 cutoff plus
-- legitimate post-cutoff stock activity, via NEW balanced posted journals
-- dated 2026-12-16. No existing journal is edited or deleted.
-- Net effect: net profit 384,912.9482 -> 416,972.81 (Manager), inventory
-- 509,319.9397 -> 491,381.3315 (Manager 491,381.33), customers/suppliers/
-- freight/COGS/purchases-discounts/stock-gains-losses all matched.
-- REC-01 reclassifies FIFO-RESTATE-2026 (51,699.01 credited to retained
-- earnings) through cost of sales, per the owner's confirmation that the
-- underlying difference arose from 2026 sales costing.
-- Idempotent: each run rebuilds these journals' lines. On a clean replay
-- database without an MSF organization it is a no-op (data migration).
-- Reversible: reverse journals ADJREC01..ADJREC10 dated 2026-12-16.

do $$
declare
  v_org uuid;
  v_branch uuid;
  r record;
  v_journal uuid;
begin
  select id into v_org from public.organizations where code = 'MSF';
  if v_org is null then
    return;
  end if;
  select id into v_branch from public.branches where organization_id = v_org and code = 'MAIN';
  if v_branch is null then
    return;
  end if;

  -- Journals first: create missing ones, clear lines of pre-existing ones.
  for r in
    select * from (values
      ('ADJREC01', 'إعادة تصنيف FIFO-RESTATE-2026 من الأرباح المحتجزة إلى تكلفة 2026 (مطابقة Manager)'),
      ('ADJREC02', 'مطابقة Manager: شحن فواتير الشراء المُرسمل في التكلفة بدل مصروف الشحن'),
      ('ADJREC03', 'مطابقة Manager: شطب WO-2 قميص كتان في تكلفة البضاعة بدل خسائر جرد'),
      ('ADJREC04', 'إلغاء أثر جسري الاستيراد المؤقتين P1/P2 المتقابلين (صفر حركة مخزون)'),
      ('ADJREC05', 'عكس أثر FIFO-CUT-REVCOR2 على تكاليف التصنيع المستحقة (رصيد Manager صفر)'),
      ('ADJREC06', 'مطابقة Manager: رفع هالك WO-1 إلى قيمة شطب المخزون 1,029.04'),
      ('ADJREC07', 'مطابقة Manager: مردودات مبيعات 161,330 مقابل مسجل 161,324'),
      ('ADJREC08', 'تسوية جسور الاستيراد المتبقية: تصفير أرباح فروق الجرد مقابل مخزون إنتاج تام'),
      ('ADJREC09', 'مطابقة Manager: ترحيل فائض تقييم المخزون المتبقي إلى تكلفة البضاعة'),
      ('ADJREC10', 'مطابقة Manager: دائن موردون زائد 5.46 (تقريب فواتير شراء)')
    ) as t(journal_number, description)
  loop
    select id into v_journal from public.journals where branch_id = v_branch and journal_number = r.journal_number;
    if v_journal is null then
      insert into public.journals (organization_id, branch_id, journal_number, journal_date, description, status, posted_at)
      values (v_org, v_branch, r.journal_number, '2026-12-16', r.description, 'posted', now());
    else
      delete from public.journal_lines where journal_id = v_journal;
    end if;
  end loop;

  for r in
    select * from (values
      ('ADJREC01', 'إعادة تصنيف FIFO-RESTATE-2026 من الأرباح المحتجزة إلى تكلفة 2026 (مطابقة Manager)', '3200', 51699.01::numeric, 0::numeric),
      ('ADJREC01', 'إعادة تصنيف FIFO-RESTATE-2026 من الأرباح المحتجزة إلى تكلفة 2026 (مطابقة Manager)', '5100', 0::numeric, 51699.01::numeric),
      ('ADJREC02', 'مطابقة Manager: شحن فواتير الشراء المُرسمل في التكلفة بدل مصروف الشحن', '5100', 3785.00::numeric, 0::numeric),
      ('ADJREC02', 'مطابقة Manager: شحن فواتير الشراء المُرسمل في التكلفة بدل مصروف الشحن', '6120', 0::numeric, 3785.00::numeric),
      ('ADJREC03', 'مطابقة Manager: شطب WO-2 قميص كتان في تكلفة البضاعة بدل خسائر جرد', '5100', 1230.40::numeric, 0::numeric),
      ('ADJREC03', 'مطابقة Manager: شطب WO-2 قميص كتان في تكلفة البضاعة بدل خسائر جرد', '6400', 0::numeric, 1230.40::numeric),
      ('ADJREC04', 'إلغاء أثر جسري الاستيراد المؤقتين P1/P2 المتقابلين (صفر حركة مخزون)', '4900', 627.42::numeric, 0::numeric),
      ('ADJREC04', 'إلغاء أثر جسري الاستيراد المؤقتين P1/P2 المتقابلين (صفر حركة مخزون)', '6400', 0::numeric, 627.42::numeric),
      ('ADJREC05', 'عكس أثر FIFO-CUT-REVCOR2 على تكاليف التصنيع المستحقة (رصيد Manager صفر)', '4900', 1600.00::numeric, 0::numeric),
      ('ADJREC05', 'عكس أثر FIFO-CUT-REVCOR2 على تكاليف التصنيع المستحقة (رصيد Manager صفر)', '1320', 100.00::numeric, 0::numeric),
      ('ADJREC05', 'عكس أثر FIFO-CUT-REVCOR2 على تكاليف التصنيع المستحقة (رصيد Manager صفر)', '2210', 0::numeric, 1700.00::numeric),
      ('ADJREC06', 'مطابقة Manager: رفع هالك WO-1 إلى قيمة شطب المخزون 1,029.04', '6180', 70.65::numeric, 0::numeric),
      ('ADJREC06', 'مطابقة Manager: رفع هالك WO-1 إلى قيمة شطب المخزون 1,029.04', '1300', 0::numeric, 70.65::numeric),
      ('ADJREC07', 'مطابقة Manager: مردودات مبيعات 161,330 مقابل مسجل 161,324', '4200', 6.00::numeric, 0::numeric),
      ('ADJREC07', 'مطابقة Manager: مردودات مبيعات 161,330 مقابل مسجل 161,324', '1200', 0::numeric, 6.00::numeric),
      ('ADJREC08', 'تسوية جسور الاستيراد المتبقية: تصفير أرباح فروق الجرد مقابل مخزون إنتاج تام', '4900', 1039.8233::numeric, 0::numeric),
      ('ADJREC08', 'تسوية جسور الاستيراد المتبقية: تصفير أرباح فروق الجرد مقابل مخزون إنتاج تام', '1320', 0::numeric, 1039.8233::numeric),
      ('ADJREC09', 'مطابقة Manager: ترحيل فائض تقييم المخزون المتبقي إلى تكلفة البضاعة', '5100', 16922.6749::numeric, 0::numeric),
      ('ADJREC09', 'مطابقة Manager: ترحيل فائض تقييم المخزون المتبقي إلى تكلفة البضاعة', '1320', 0::numeric, 16922.6749::numeric),
      ('ADJREC10', 'مطابقة Manager: دائن موردون زائد 5.46 (تقريب فواتير شراء)', '2100', 5.46::numeric, 0::numeric),
      ('ADJREC10', 'مطابقة Manager: دائن موردون زائد 5.46 (تقريب فواتير شراء)', '1320', 0::numeric, 5.46::numeric)
    ) as t(journal_number, description, account_code, debit, credit)
  loop
    select id into v_journal from public.journals where branch_id = v_branch and journal_number = r.journal_number;
    insert into public.journal_lines (journal_id, account_code, account_id, debit, credit, currency_code, exchange_rate, description)
    select v_journal, a.account_code, a.id, r.debit, r.credit, 'EGP', 1, r.description
    from public.chart_of_accounts a
    where a.organization_id = v_org and a.account_code = r.account_code;
  end loop;
end $$;
