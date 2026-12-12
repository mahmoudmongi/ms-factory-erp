-- Unwind the Manager-import shipping reclassification (MGR-RCL-SHIP-P<n>):
-- shipping on the affected purchase invoices was moved from the shipping
-- expense account (6120) into raw-material inventory (1300), while the
-- companion journals (MGRJV-P<n>) keep the shipping credited to suppliers
-- (2100) with the supplier attributed.
--
-- Evidence on QA: for every affected invoice, posted payments plus posted
-- purchase returns equal the item-lines total exactly, so the shipping was
-- never owed to (or paid through) the supplier. Attributed companion lines
-- therefore left every such supplier showing a permanent shipping balance,
-- and the shipping expense account read zero for these invoices.
--
-- Correction (guarded and idempotent):
--   1) Post MGR-RCL2-SHIP-P<n> reversing each MGR-RCL-SHIP-P<n>
--      (Dr 6120 مصروفات شحن / Cr 1300 مخزون خامات), linked via reversal_of.
--      The original reclassification journals stay posted for audit; the
--      pair nets to zero and the companion's shipping debit stands on 6120.
--   2) Detach the supplier attribution from the companion 2100 lines of
--      exactly those invoices (keyed by the existence of their RCL journal),
--      so party statements/balances no longer carry the shipping. The GL
--      control credit itself is untouched.
--
-- Safe on production (starter chart / no imported journals: both blocks
-- simply match nothing).

do $$
declare
  v_src record;
  v_ship numeric;
  v_new_journal uuid;
  v_inv_id uuid;
  v_ship_id uuid;
begin
  for v_src in
    select j.*
    from public.journals j
    where j.journal_number like 'MGR-RCL-SHIP-P%'
      and j.journal_number ~ '^MGR-RCL-SHIP-P[0-9]+$'
      and j.status = 'posted'
    order by j.journal_date, j.journal_number
  loop
    if exists (select 1 from public.journals where journal_number = 'MGR-RCL2' || substring(v_src.journal_number from 8)) then
      continue;
    end if;

    select coalesce(sum(jl.debit - jl.credit), 0) into v_ship
    from public.journal_lines jl
    where jl.journal_id = v_src.id and jl.account_code = '1300';

    select id into v_inv_id from public.chart_of_accounts
    where account_code = '1300' and organization_id = v_src.organization_id;
    select id into v_ship_id from public.chart_of_accounts
    where account_code = '6120' and organization_id = v_src.organization_id;

    if v_inv_id is null or v_ship_id is null or coalesce(v_ship, 0) <= 0 then
      continue;
    end if;

    insert into public.journals (
      organization_id, branch_id, journal_number, journal_date, description,
      status, reversal_of, created_by, posted_at
    ) values (
      v_src.organization_id, v_src.branch_id,
      'MGR-RCL2' || substring(v_src.journal_number from 8),
      v_src.journal_date,
      'تصحيح استيراد: عكس إعادة تصنيف شحن فاتورة شراء ' || substring(v_src.journal_number from 15) ||
      ' من المخزون إلى مصروفات الشحن — الشحن مصروف مستقل لا يُحمّل على تكلفة الأصناف ولا يُستحق للمورد (المدفوع يساوي إجمالي الأصناف)',
      'posted', v_src.id, v_src.created_by, now()
    ) returning id into v_new_journal;

    insert into public.journal_lines (
      journal_id, account_id, account_code, debit, credit, description, currency_code, exchange_rate
    ) values
      (v_new_journal, v_ship_id, '6120', v_ship, 0,
       'إعادة شحن فاتورة شراء ' || substring(v_src.journal_number from 15) || ' إلى مصروفات الشحن (عكس ' || v_src.journal_number || ')',
       'EGP', 1),
      (v_new_journal, v_inv_id, '1300', 0, v_ship,
       'إلغاء تحميل شحن فاتورة شراء ' || substring(v_src.journal_number from 15) || ' على المخزون (عكس ' || v_src.journal_number || ')',
       'EGP', 1);
  end loop;
end $$;

-- 2) Detach supplier attribution from the companions of the same invoices.
update public.journal_lines jl
set party_id = null
from public.journals j
where jl.journal_id = j.id
  and jl.account_code = '2100'
  and jl.party_id is not null
  and j.journal_number ~ '^MGRJV-P[0-9]+$'
  and exists (
    select 1 from public.journals r
    where r.journal_number = 'MGR-RCL-SHIP-P' || substring(j.journal_number from 8)
      and r.status = 'posted'
  );
