-- Attribute the MGRJV-P79 / MGRJV-P81 companion credits to مصنع Hook
-- (supplier, MGR-5F875F44FF37), closing the one-sided settlement balance
-- left by the two never-imported purchase documents, the same derived-
-- companion class as MGRJV-P77 (see 20261212183200).
--
-- Evidence on QA (exact pairing):
--   * Invoice companions (purchase documents 79 and 81 were never
--     imported -- no documents rows; the only documents numbered 79/81
--     are unrelated sales invoices):
--       MGRJV-P79 (2026-05-19) -- Dr7200 1,260 / Cr2100 1,260
--       MGRJV-P81 (2026-05-20) -- Dr7200 2,480 / Cr2100 2,480
--     both 2100 credits left party-less ('Manager counterpart').
--   * Settlement: MGR-JRN-069 (2026-05-19, 'تسديد ثمن قماش التطعيم
--     للقميص Gucci + تطريز 124 قطعة ب20ج') -- Dr2100 1,260 + Dr2100 2,480
--     attributed to مصنع Hook / Cr1200 3,740 attributed to عبد الرحمن
--     الجمل (customer). The two debit lines mirror the two companion
--     credits amount for amount (1,260 + 2,480 = 3,740).
-- Neither companion journal is linked to a source document, so once
-- attributed the credits count as manual party movements: مصنع Hook's
-- payable balance rises by exactly 3,740 (103,875.02 -> 107,615.02; the
-- 0.02 is a pre-existing fractional purchase total, Manager shows the
-- round 107,615), while عبد الرحمن الجمل stays at exactly zero because
-- his 3,740 credit line is untouched.
--
-- Only the party attribution changes; no GL amounts move. Guarded by the
-- matching attributed settlement lines in MGR-JRN-069, so the update is
-- a no-op anywhere the pair does not exist (e.g. a clean replay).

update public.journal_lines jl
set party_id = p.id
from public.journals j
join public.parties p
  on p.party_code = 'MGR-5F875F44FF37'
  and p.organization_id = j.organization_id
where jl.journal_id = j.id
  and j.journal_number in ('MGRJV-P79', 'MGRJV-P81')
  and j.status = 'posted'
  and jl.account_code = '2100'
  and jl.party_id is null
  and jl.debit = 0
  and ((j.journal_number = 'MGRJV-P79' and jl.credit = 1260)
    or (j.journal_number = 'MGRJV-P81' and jl.credit = 2480))
  and exists (
    select 1
    from public.journals pay
    join public.journal_lines pl on pl.journal_id = pay.id
    where pay.journal_number = 'MGR-JRN-069'
      and pay.status = 'posted'
      and pl.account_code = '2100'
      and pl.debit = jl.credit
      and pl.credit = 0
      and pl.party_id = p.id
  );
