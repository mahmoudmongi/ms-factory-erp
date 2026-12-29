-- Four Manager-era 2100 lines were imported without a party, which hides them from
-- every party statement and blocks the guard from ever reversing them. Each pair
-- cancels itself (the receipt/debit-note duplicate and the unapproved automatic
-- embroidery cost), so tagging the party leaves every balance exactly as it is and
-- only makes the lines visible where they belong.
update public.journal_lines jl
   set party_id = p.id
  from public.journals j, public.parties p
 where jl.journal_id = j.id
   and jl.party_id is null
   and jl.account_code in ('1200','2100')
   and p.organization_id = j.organization_id
   and (
     (p.party_code = 'MGR-S-008' and j.journal_number in ('MF-584E12F185F741','MGR-ADJ-EMB-COST-REV'))
     or (p.party_code = 'MGR-S-009' and j.journal_number in ('MGR-RV-77','MGR-ADJ-DUP-RV-77'))
   );

comment on column public.journal_lines.party_id is
'الطرف على سطور 1200/2100 إلزامي عند الكتابة (حارس deferred)؛ أُكمل لأربعة سطور مستوردة من Manager في 2026-12-29';
