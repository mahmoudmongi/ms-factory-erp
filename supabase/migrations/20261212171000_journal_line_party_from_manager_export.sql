-- Applies the party attribution carried on the lines of the Manager.io
-- manual-journal export ("قيود اليومية.xlsx": date, account with the party
-- as a sub-account of العملاء/الموردون, debit, credit) to journal_lines that
-- are still unattributed or were guessed wrongly in the first backfill.
--
-- Matching is deliberately strict: a file row applies only when exactly one
-- candidate line exists in posted, unlinked journals for the key
-- (journal_date, account_code, debit, credit) and the key is unique in the
-- file itself. Ambiguous keys are skipped (the two identical Khoulio 9,000
-- credits were already attributed correctly). Party names are resolved by
-- normalized name_ar within the journal's organization. One extra keyed fix
-- covers MGR-JRN-097, whose imported journal_date differs from the Manager
-- entry date by two months, matched by journal number + amount instead.
--
-- Derived journals (payment/purchase companions of documents that were
-- never imported) do not appear in a manual-journal export and stay
-- unattributed until their Manager source lists are provided.

create temp table jp_party_stage(
  journal_date date,
  account_code text,
  debit numeric,
  credit numeric,
  party_name text
);

insert into jp_party_stage values
('2026-11-15','1200',0,95040,'عبد الرحمن الجمل'),
('2026-11-15','2100',95040,0,'مصنع Hook'),
('2026-10-22','1200',0,39000,'مكتب خوليو'),
('2026-09-13','1200',0,13000,'مكتب خوليو'),
('2026-09-02','2100',16330,0,'وجدي جرجس'),
('2026-08-30','2100',4790,0,'وجدي جرجس'),
('2026-08-30','1200',0,4790,'كرم سيد'),
('2026-08-24','1200',0,2880,'عبد الرحمن الجمل'),
('2026-08-24','2100',0,3240,'مصنع Hook'),
('2026-08-10','2100',14740,0,'مصنع MS Factory'),
('2026-07-31','2100',30000,0,'وجدي جرجس'),
('2026-06-18','1200',0,13000,'مكتب خوليو'),
('2026-06-17','2100',2000,0,'مصنع MS Factory'),
('2026-06-11','1200',0,7430,'كرم سيد'),
('2026-06-11','2100',0,22000,'مصنع MS Factory'),
('2026-06-11','2100',29430,0,'وجدي جرجس'),
('2026-06-11','2100',20000,0,'مصنع MS Factory'),
('2026-06-05','1200',0,39460,'عبد الرحمن الجمل'),
('2026-06-05','2100',54660,0,'مصنع Hook'),
('2026-05-26','1200',0,3700,'محمد البطاط Secret'),
('2026-05-19','1200',0,3740,'عبد الرحمن الجمل'),
('2026-05-19','2100',1260,0,'مصنع Hook'),
('2026-05-19','2100',2480,0,'مصنع Hook'),
('2026-05-17','2100',1700,0,'شكري اسعد'),
('2026-05-16','2100',30000,0,'مصنع Hook'),
('2026-05-09','1200',0,9000,'مكتب خوليو'),
('2026-05-09','1200',0,9000,'مكتب خوليو'),
('2026-05-08','2100',40000,0,'مصنع Hook'),
('2026-05-08','1200',0,20000,'مكتب خوليو'),
('2026-04-30','2100',24000,0,'مصنع Hook'),
('2026-04-29','1200',0,12880,'عبد الرحمن الجمل'),
('2026-04-29','2100',12880,0,'مصنع Hook'),
('2026-04-22','2100',40000,0,'مصنع Hook'),
('2026-04-18','1200',0,9200,'عبد الرحمن الجمل'),
('2026-04-18','2100',9200,0,'مصنع Hook'),
('2026-04-14','2100',40000,0,'علاء صفار'),
('2026-03-23','1200',0,415,'محمد الزمراني'),
('2026-03-17','1200',0,245,'مكتب خوليو'),
('2026-03-13','1200',0,420,'مكتب خوليو'),
('2026-02-25','2100',18000,0,'كرم السيد'),
('2026-02-11','1200',0,2100,'سعد الجندي'),
('2026-02-11','1200',0,900,'مكتب الرحمة'),
('2026-02-11','1200',0,50,'حمادة عقدة'),
('2025-12-20','1200',0,300,'خالد فياض'),
('2025-12-20','1200',0,650,'محمد فياض'),
('2025-12-14','1200',0,1225,'مكتب الرحمة'),
('2025-12-11','2100',2000,0,'كرم السيد'),
('2025-12-11','1200',0,2000,'سعد الجندي'),
('2025-06-18','2100',550,0,'وجدي جرجس'),
('2025-06-18','2100',300,0,'وجدي جرجس'),
('2025-05-31','2100',2600,0,'مستلزمات'),
('2025-05-31','2100',0,2600,'مصنع MS Factory'),
('2025-05-30','1200',0,4280,'سعد الجندي'),
('2025-05-30','2100',4280,0,'عبد الرحمن الدهشوري'),
('2025-05-30','2100',40000,0,'وجدي جرجس'),
('2025-04-27','2100',13000,0,'عبد الرحمن الدهشوري'),
('2025-04-27','2100',0,13000,'مصنع MS Factory'),
('2025-01-17','2100',800,0,'وجدي جرجس');

with resolved as (
  select f.journal_date, f.account_code, f.debit, f.credit, p.id as file_party_id, p.organization_id as party_org,
         count(*) over (partition by f.journal_date, f.account_code, f.debit, f.credit, p.organization_id) as file_n
  from jp_party_stage f
  join public.parties p on trim(regexp_replace(replace(p.name_ar,'"',' '),'\s+',' ','g')) = f.party_name
),
cand as (
  select r.file_party_id, jl.id as line_id,
         r.file_n,
         count(*) over (partition by r.journal_date, r.account_code, r.debit, r.credit, r.party_org) as db_n
  from resolved r
  join public.journals j on j.journal_date::date = r.journal_date and j.status='posted' and r.party_org = j.organization_id
  join public.journal_lines jl on jl.journal_id=j.id and jl.account_code=r.account_code and jl.debit=r.debit and jl.credit=r.credit
  where not exists (select 1 from public.sales_invoices si where si.journal_id = j.id)
    and not exists (select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
    and not exists (select 1 from public.cash_documents c where c.journal_id = j.id)
    and not exists (select 1 from public.sales_returns sr where sr.journal_id = j.id)
    and not exists (select 1 from public.purchase_returns pr where pr.journal_id = j.id)
),
targets as (select line_id, file_party_id from cand where file_n = 1 and db_n = 1)
update public.journal_lines jl
set party_id = t.file_party_id
from targets t
where jl.id = t.line_id and jl.party_id is distinct from t.file_party_id;

-- Date-shifted journal: keyed by journal number + amount instead of date.
update public.journal_lines jl
set party_id = p.id
from public.journals j, public.parties p
where jl.journal_id = j.id
  and j.journal_number = 'MGR-JRN-097'
  and jl.account_code = '2100' and jl.debit = 14740 and jl.credit = 0 and jl.party_id is null
  and j.status = 'posted'
  and trim(regexp_replace(replace(p.name_ar,'"',' '),'\s+',' ','g')) = 'مصنع MS Factory'
  and p.organization_id = j.organization_id
  and not exists (select 1 from public.sales_invoices si where si.journal_id = j.id)
  and not exists (select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
  and not exists (select 1 from public.cash_documents c where c.journal_id = j.id)
  and not exists (select 1 from public.sales_returns sr where sr.journal_id = j.id)
  and not exists (select 1 from public.purchase_returns pr where pr.journal_id = j.id);

drop table jp_party_stage;
