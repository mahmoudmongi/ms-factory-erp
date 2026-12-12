-- Attribute the MGRJV-P77 companion credit to شكري اسعد (subcontractor,
-- MGR-125A85F50130), closing his otherwise one-sided balance.
--
-- Evidence on QA (exact pairing, both on 2026-05-17, the only two journals
-- posted that day):
--   * Payment: MGR-JRN-068 'سداد حساب التطريز Gucci' — Dr2100 1,700
--     attributed to شكري اسعد (from the Manager manual-journal export,
--     see 20261212171000 stage row 2026-05-17) / Cr112001 بنك CIB 1,600 /
--     Cr112004 Wallet - Mahmoud 100.
--   * Invoice companion: MGRJV-P77 (purchase invoice #77) — Dr7200
--     تكاليف تشغيل لدى الغير 1,600 + Dr6120 مصروفات شحن 100 / Cr2100 1,700
--     'Manager counterpart', left unattributed because purchase document
--     77 was never imported (no documents row), the derived-companion
--     class noted in 20261212171000.
-- The payment split mirrors the invoice split exactly (bank 1,600 =
-- subcontract work 1,600, wallet 100 = shipping 100), so the companion
-- credit is the payable side of the settled embroidery account. Neither
-- journal is linked to a source document, so both count as manual party
-- movements: attributing the credit takes شكري اسعد from raw +1,700
-- (displayed -1,700 for a subcontractor) to exactly zero.
--
-- Only the party attribution changes; no GL amounts move. Guarded by the
-- matching attributed payment journal, so the update is a no-op anywhere
-- the pair does not exist (e.g. production).

update public.journal_lines jl
set party_id = p.id
from public.journals j
join public.parties p
  on p.party_code = 'MGR-125A85F50130'
  and p.organization_id = j.organization_id
where jl.journal_id = j.id
  and j.journal_number = 'MGRJV-P77'
  and j.status = 'posted'
  and jl.account_code = '2100'
  and jl.party_id is null
  and jl.debit = 0
  and jl.credit = 1700
  and exists (
    select 1
    from public.journals pay
    join public.journal_lines pl on pl.journal_id = pay.id
    where pay.journal_number = 'MGR-JRN-068'
      and pay.status = 'posted'
      and pl.account_code = '2100'
      and pl.debit = 1700
      and pl.credit = 0
      and pl.party_id = p.id
  );
