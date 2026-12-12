-- Manual journal lines gain an explicit party attribution, the way Manager.io
-- carries the customer/supplier on every journal line. Party balances and
-- statements then include posted manual journals that touch the 1200/2100
-- control accounts (settlements, discounts, account تصفيات) instead of
-- silently dropping them. Journals already linked to a source document are
-- excluded at read time, so nothing is ever double counted.
--
-- Backfill (idempotent, attributed lines only are touched):
--   1) Import companion journals ("قيد مصاحب لفاتورة بيع/شراء رقم N") belong
--      to the party of invoice N in the same organization.
--   2) Reversals of a companion journal inherit its line attribution.
--   3) Manually named journals reviewed line by line: the control-account
--      line clearly belongs to the named party. Deliberately left
--      unattributed: ambiguous journals ("حساب الصيفي", "سداد دفعة كرم" with
--      no which-party evidence, payment companion journals MGR-PAY-*J whose
--      supplier is unknown) until the user confirms them.

alter table public.journal_lines
  add column if not exists party_id uuid references public.parties(id) on delete set null;

create index if not exists journal_lines_party_id_idx
  on public.journal_lines(party_id) where party_id is not null;

-- 1) Companion journals -> the invoice party, by invoice number.
update public.journal_lines jl
set party_id = d.party_id
from public.journals j, public.documents d
where jl.journal_id = j.id
  and jl.party_id is null
  and jl.account_code in ('1200','2100')
  and j.organization_id = d.organization_id
  and d.party_id is not null
  and j.description ~ '^استيراد Manager: قيد مصاحب لفاتورة (بيع|شراء) رقم [0-9]+\s*$'
  and d.document_number = substring(j.description from 'رقم ([0-9]+)\s*$')
  and d.document_type = case when j.description like '%فاتورة بيع%' then 'sales_invoice' else 'purchase_invoice' end
  and not exists (select 1 from public.sales_invoices si where si.journal_id = j.id)
  and not exists (select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
  and not exists (select 1 from public.cash_documents c where c.journal_id = j.id)
  and not exists (select 1 from public.sales_returns sr where sr.journal_id = j.id)
  and not exists (select 1 from public.purchase_returns pr where pr.journal_id = j.id);

-- 2) Reversals of companions ("Reversal of MGRJV-P74 — ...") inherit the
--    attribution of the original journal line on the same control account.
update public.journal_lines jl
set party_id = (
  select jl2.party_id
  from public.journals j
  join public.journals jo
    on jo.organization_id = j.organization_id
   and jo.journal_number = split_part(split_part(j.description, 'Reversal of ', 2), ' — ', 1)
  join public.journal_lines jl2
    on jl2.journal_id = jo.id
   and jl2.account_code = jl.account_code
   and jl2.party_id is not null
  where j.id = jl.journal_id
  limit 1
)
where jl.party_id is null
  and jl.account_code in ('1200','2100')
  and exists (
    select 1 from public.journals j2
    where j2.id = jl.journal_id and j2.description like 'Reversal of %'
  )
  and not exists (select 1 from public.sales_invoices si where si.journal_id = jl.journal_id)
  and not exists (select 1 from public.purchase_invoices pi where pi.journal_id = jl.journal_id)
  and not exists (select 1 from public.cash_documents c where c.journal_id = jl.journal_id)
  and not exists (select 1 from public.sales_returns sr where sr.journal_id = jl.journal_id)
  and not exists (select 1 from public.purchase_returns pr where pr.journal_id = jl.journal_id);

-- 3) Explicitly named manual journals, reviewed line by line. The
--    account_code picks the control-account line that belongs to the party;
--    any other control line in the same journal stays unattributed.
with att(journal_number, account_code, party_code) as (
  values
    -- مكتب خوليو (customer): settlements, transfers and the two March
    -- discount journals (his were the only March 2026 sales invoices).
    ('MGR-JRN-064','1200','MGR-C69396F7938E'),
    ('MGR-JRN-065','1200','MGR-C69396F7938E'),
    ('MGR-JRN-066','1200','MGR-C69396F7938E'),
    ('MGR-JRN-078','1200','MGR-C69396F7938E'),
    ('MGR-JRN-096','1200','MGR-C69396F7938E'),
    ('MGR-JRN-098','1200','MGR-C69396F7938E'),
    ('MGR-JRN-046','1200','MGR-C69396F7938E'),
    ('MGR-JRN-047','1200','MGR-C69396F7938E'),
    -- عبد الرحمن الجمل (customer)
    ('MGR-JRN-056','1200','MGR-019DA222953D'),
    ('MGR-JRN-058','1200','MGR-019DA222953D'),
    ('MGR-JRN-074','1200','MGR-019DA222953D'),
    ('MGR-JRN-088','1200','MGR-019DA222953D'),
    ('MGR-JRN-099','1200','MGR-019DA222953D'),
    -- مصنع Hook (supplier): the 2100 side of the same settlement journal.
    ('MGR-JRN-099','2100','MGR-5F875F44FF37'),
    -- كرم سيد (customer, not كرم السيد the supplier)
    ('MGR-JRN-020','1200','MGR-019DC6EB9449'),
    ('MGR-JRN-075','1200','MGR-019DC6EB9449'),
    ('MGR-JRN-092','1200','MGR-019DC6EB9449'),
    -- مكتب الرحمة (customer)
    ('MGR-JRN-021','1200','MGR-E724265FF59C'),
    ('MGR-JRN-032','1200','MGR-E724265FF59C'),
    -- محمد فياض / خالد فياض / حمادة عقدة / البطاط (customers)
    ('MGR-JRN-024','1200','MGR-39F4F2CEF269'),
    ('MGR-JRN-025','1200','MGR-4426A211CB56'),
    ('MGR-JRN-034','1200','MGR-175D51ACE92F'),
    ('MGR-JRN-070','1200','MGR-F9161940B23B'),
    -- سعد الجندي (customer, not سعد الجندي"Kinzo" the supplier)
    ('MGR-JRN-036','1200','MGR-C6017672E995'),
    -- عبد الرحمن الدهشوري (supplier): both lines of his settlement journal.
    ('MGR-JRN-005','1200','MGR-BE501D3699CB'),
    ('MGR-JRN-005','2100','MGR-BE501D3699CB'),
    -- وجدي جرجس (supplier)
    ('MGR-JRN-001','2100','MGR-F05253193FE5'),
    ('MGR-JRN-007','2100','MGR-F05253193FE5'),
    ('MGR-JRN-076','2100','MGR-F05253193FE5'),
    ('MGR-JRN-077','2100','MGR-F05253193FE5'),
    ('MGR-JRN-094','2100','MGR-F05253193FE5')
)
update public.journal_lines jl
set party_id = p.id
from public.journals j, public.parties p, att a
where jl.journal_id = j.id
  and jl.party_id is null
  and j.journal_number = a.journal_number
  and jl.account_code = a.account_code
  and p.party_code = a.party_code
  and p.organization_id = j.organization_id
  and not exists (select 1 from public.sales_invoices si where si.journal_id = j.id)
  and not exists (select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
  and not exists (select 1 from public.cash_documents c where c.journal_id = j.id)
  and not exists (select 1 from public.sales_returns sr where sr.journal_id = j.id)
  and not exists (select 1 from public.purchase_returns pr where pr.journal_id = j.id);
