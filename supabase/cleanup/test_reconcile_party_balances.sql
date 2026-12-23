-- Test-only correction journals from Manager AR/AP reconciliation.
-- Each journal is created as a system journal and its control line gets party_id.
begin;
create temp table _adj (journal_number text, journal_date date, description text, account_code text, debit numeric, credit numeric, party_name text) on commit drop;
insert into _adj values ('MGR-ADJ-AR-001','2026-12-23','Manager AR reconciliation: احمد الحيوي missing receipt','1100',40,0,null);
insert into _adj values ('MGR-ADJ-AR-001','2026-12-23','Manager AR reconciliation: احمد الحيوي missing receipt','1200',0,40,'احمد الحيوي');
insert into _adj values ('MGR-ADJ-AR-002','2026-12-23','Manager AR reconciliation: الحاج/ يسري Plaza missing receipt','1100',80,0,null);
insert into _adj values ('MGR-ADJ-AR-002','2026-12-23','Manager AR reconciliation: الحاج/ يسري Plaza missing receipt','1200',0,80,'الحاج/ يسري ""Plaza""');
insert into _adj values ('MGR-ADJ-AR-003','2026-12-23','Manager AR reconciliation: مكتب الرحمة missing receipt','1100',60,0,null);
insert into _adj values ('MGR-ADJ-AR-003','2026-12-23','Manager AR reconciliation: مكتب الرحمة missing receipt','1200',0,60,'مكتب الرحمة');
insert into _adj values ('MGR-ADJ-AR-004','2026-12-23','Manager AR reconciliation: مكتب خوليو missing receipt','1100',10,0,null);
insert into _adj values ('MGR-ADJ-AR-004','2026-12-23','Manager AR reconciliation: مكتب خوليو missing receipt','1200',0,10,'مكتب خوليو');
insert into _adj values ('MGR-ADJ-AP-001','2026-12-23','Manager AP reconciliation: سعد الجندي Kinzo short payment','2100',30,0,'سعد الجندي""Kinzo""');
insert into _adj values ('MGR-ADJ-AP-001','2026-12-23','Manager AP reconciliation: سعد الجندي Kinzo short payment','1100',0,30,null);
insert into _adj values ('MGR-ADJ-AP-002','2026-12-23','Manager AP reconciliation: شكري اسعد payment fee','6150',15,0,null);
insert into _adj values ('MGR-ADJ-AP-002','2026-12-23','Manager AP reconciliation: شكري اسعد payment fee','2100',0,15,'شكري اسعد');
insert into _adj values ('MGR-ADJ-AP-003','2026-12-23','Manager AP reconciliation: علاء صفار invoice rounding','2100',40,0,'علاء صفار');
insert into _adj values ('MGR-ADJ-AP-003','2026-12-23','Manager AP reconciliation: علاء صفار invoice rounding','1300',0,40,null);
insert into _adj values ('MGR-ADJ-AP-004','2026-12-23','Manager AP reconciliation: كرم السيد payment/refund difference','1100',100,0,null);
insert into _adj values ('MGR-ADJ-AP-004','2026-12-23','Manager AP reconciliation: كرم السيد payment/refund difference','2100',0,100,'كرم السيد');
insert into _adj values ('MGR-ADJ-AP-004','2026-12-23','Manager AP reconciliation: كرم السيد payment/refund difference','2100',90,0,'كرم السيد');
insert into _adj values ('MGR-ADJ-AP-004','2026-12-23','Manager AP reconciliation: كرم السيد payment/refund difference','1100',0,90,null);
insert into _adj values ('MGR-ADJ-AP-005','2026-12-23','Manager AP reconciliation: محمد علامة invoice rounding','2100',75,0,'محمد علامة');
insert into _adj values ('MGR-ADJ-AP-005','2026-12-23','Manager AP reconciliation: محمد علامة invoice rounding','1300',0,75,null);
insert into _adj values ('MGR-ADJ-AP-006','2026-12-23','Manager AP reconciliation: مستلزمات invoice rounding','2100',350.2,0,'مستلزمات');
insert into _adj values ('MGR-ADJ-AP-006','2026-12-23','Manager AP reconciliation: مستلزمات invoice rounding','1300',0,350.2,null);
insert into _adj values ('MGR-ADJ-AP-007','2026-12-23','Manager AP reconciliation: مصنع Hook invoice and payment differences','2100',600,0,'مصنع Hook');
insert into _adj values ('MGR-ADJ-AP-007','2026-12-23','Manager AP reconciliation: مصنع Hook invoice and payment differences','1300',0,600,null);
insert into _adj values ('MGR-ADJ-AP-007','2026-12-23','Manager AP reconciliation: مصنع Hook invoice and payment differences','1300',2625,0,null);
insert into _adj values ('MGR-ADJ-AP-007','2026-12-23','Manager AP reconciliation: مصنع Hook invoice and payment differences','2100',0,2625,'مصنع Hook');
insert into _adj values ('MGR-ADJ-AP-007','2026-12-23','Manager AP reconciliation: مصنع Hook invoice and payment differences','6150',785,0,null);
insert into _adj values ('MGR-ADJ-AP-007','2026-12-23','Manager AP reconciliation: مصنع Hook invoice and payment differences','2100',0,785,'مصنع Hook');
insert into _adj values ('MGR-ADJ-AP-008','2026-12-23','Manager AP reconciliation: وجدي جرجس payment fee','6150',15,0,null);
insert into _adj values ('MGR-ADJ-AP-008','2026-12-23','Manager AP reconciliation: وجدي جرجس payment fee','2100',0,15,'وجدي جرجس');
do $repair$
declare
  v_org uuid; v_branch uuid; v_user uuid; v_journal uuid; v_lines jsonb; r record; v_count int;
begin
  select id into v_org from public.organizations order by created_at limit 1;
  select id into v_branch from public.branches where organization_id=v_org order by created_at limit 1;
  select id into v_user from public.profiles where username='mahmoud.mongy' and is_active limit 1;
  if v_org is null or v_branch is null or v_user is null then raise exception 'Missing Test organization/branch/user'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',v_user,'role','authenticated')::text, true);
  for r in select journal_number, min(journal_date) as journal_date, min(description) as description from _adj group by journal_number order by journal_number loop
    if exists(select 1 from public.journals where branch_id=v_branch and journal_number=r.journal_number) then
      raise exception 'Journal % already exists', r.journal_number;
    end if;
    select jsonb_agg(jsonb_build_object(
      'account_id',(select id from public.chart_of_accounts where organization_id=v_org and account_code=a.account_code and is_active and allow_posting),
      'debit',a.debit,'credit',a.credit,'currency_code','EGP','exchange_rate',1,'description',a.description
    )) into v_lines from _adj a where a.journal_number=r.journal_number;
    if v_lines is null then raise exception 'No lines for %',r.journal_number; end if;
    v_journal := private.create_journal_draft_impl(v_org,v_branch,r.journal_number,r.journal_date,r.description,v_lines);
    perform private.post_journal_impl(v_journal);
    update public.journal_lines jl
       set party_id=p.id
      from _adj a join public.parties p on p.organization_id=v_org and p.name_ar=a.party_name
     where jl.journal_id=v_journal and jl.account_code=a.account_code and a.party_name is not null and a.journal_number=r.journal_number;
    get diagnostics v_count = row_count;
    if v_count=0 and exists(select 1 from _adj a where a.journal_number=r.journal_number and a.party_name is not null) then
      raise exception 'No party update for %',r.journal_number;
    end if;
    raise notice 'Posted % as %',r.journal_number,v_journal;
  end loop;
end
$repair$;

do $verify$
declare v_debit numeric; v_credit numeric;
begin
  select round(sum(debit),2),round(sum(credit),2) into v_debit,v_credit
  from public.journal_lines jl join public.journals j on j.id=jl.journal_id
  where j.journal_number like 'MGR-ADJ-%' and j.status='posted';
  if v_debit<>v_credit then raise exception 'Reconciliation journals unbalanced: debit %, credit %',v_debit,v_credit; end if;
  raise notice 'Verified MGR-ADJ journals debit=% credit=%',v_debit,v_credit;
end
$verify$;
commit;
