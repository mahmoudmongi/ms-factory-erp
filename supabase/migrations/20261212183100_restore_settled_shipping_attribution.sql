-- Follow-up to 20261212183000: restore the supplier attribution on the
-- companion 2100 lines of the six RCL invoices whose shipping settlement
-- already exists as attributed manual journals against the same supplier:
--
--   * وجدي جرجس (invoices 3, 32): the shipping was paid through the
--     supplier account in cash journals — MGR-JRN-001 Dr2100 800
--     (2025-01-17, invoice 3 shipping) and MGR-JRN-007/008
--     Dr2100 550 + 300 (2025-06-18, invoice 32 shipping 850). The companion
--     credits (Cr2100 800 / 850) are the payable side of those settlements;
--     detaching them left the cash debits unmatched (+1,650 raw).
--   * مستلزمات (invoices 11, 18, 22, 23): MGR-JRN-006 Dr2100 2,600 settles
--     exactly the remaining docs/cash gap (2,465.21) plus the companions'
--     net shipping/discount credit (134.79 = 485 shipping - 350.21
--     discounts). Detaching the companions left +134.79 raw.
--
-- Only the party attribution changes; no GL amounts move. The four
-- suppliers named by the owner (invoices 6, 7, 15, 16, 31, 37) have no
-- such settling journals, so their companions stay detached and their
-- balances stay zero. UI totals already exclude shipping (6120) from the
-- amount due, so invoice settlement displays are unaffected either way.
--
-- No-op on production (no imported RCL/companion journals there).

update public.journal_lines jl
set party_id = d.party_id
from public.journals j
join public.documents d
  on d.document_type = 'purchase_invoice'
  and d.document_number = substring(j.journal_number from 8)
  and d.organization_id = j.organization_id
where jl.journal_id = j.id
  and jl.account_code = '2100'
  and jl.party_id is null
  and j.journal_number in ('MGRJV-P3', 'MGRJV-P32', 'MGRJV-P11', 'MGRJV-P18', 'MGRJV-P22', 'MGRJV-P23');
