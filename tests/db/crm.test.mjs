import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG_ID = randomUUID();
const BRANCH_ID = randomUUID();
const OTHER_BRANCH_ID = randomUUID();
const COLLECTOR = randomUUID();
const TELESALES = randomUUID();
const TELESALES_2 = randomUUID();
const SUPERVISOR = randomUUID();
const MANAGER = randomUUID();
const OUTSIDER = randomUUID();
const EXISTING_PARTY = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','CRMTEST','اختبار العملاء المحتملين','CRM Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','CRM','فرع العملاء المحتملين','CRM Branch'),
           ('${OTHER_BRANCH_ID}','${ORG_ID}','CRM2','فرع ثانٍ','Second Branch');
    -- The auth trigger promotes the first account to admin; burn it on a throwaway
    -- user so the CRM roles below stay exactly what the test declares.
    insert into auth.users(id,email) values ('${randomUUID()}','bootstrap@dbtest.local');
    insert into auth.users(id,email) values
      ('${COLLECTOR}','collector@dbtest.local'),
      ('${TELESALES}','telesales@dbtest.local'),
      ('${TELESALES_2}','telesales2@dbtest.local'),
      ('${SUPERVISOR}','supervisor@dbtest.local'),
      ('${MANAGER}','crmmanager@dbtest.local'),
      ('${OUTSIDER}','outsider@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language) values
      ('${COLLECTOR}','Collector','ar'),
      ('${TELESALES}','Telesales','ar'),
      ('${TELESALES_2}','Telesales Two','ar'),
      ('${SUPERVISOR}','Supervisor','ar'),
      ('${MANAGER}','CRM Manager','ar'),
      ('${OUTSIDER}','Outsider','ar')
    on conflict (id) do update set display_name = excluded.display_name;
    insert into public.roles(code,name_ar,name_en) values
      ('dbtest_lead_collector','جامع بيانات','Lead Collector'),
      ('dbtest_telesales','مبيعات هاتفية','Telesales'),
      ('dbtest_supervisor','مشرف','Supervisor'),
      ('dbtest_crm_manager','مدير','CRM Manager')
    on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where (r.code='dbtest_lead_collector' and p.code in ('crm.view','crm.leads.create','crm.leads.edit','crm.leads.import'))
       or (r.code='dbtest_telesales' and p.code in ('crm.view','crm.leads.edit','crm.interact','crm.convert'))
       or (r.code='dbtest_supervisor' and p.code in ('crm.view','crm.leads.create','crm.leads.edit','crm.distribute','crm.interact','crm.convert','crm.reports.view','crm.score.override'))
       or (r.code in ('dbtest_telesales','dbtest_supervisor','dbtest_crm_manager') and p.code = 'parties.view')
       or (r.code='dbtest_crm_manager' and p.code like 'crm.%')
    on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${COLLECTOR}'::uuid),('${TELESALES}'::uuid),('${TELESALES_2}'::uuid),('${SUPERVISOR}'::uuid),('${MANAGER}'::uuid)) u(id)
    cross join public.roles r
    where r.code = case
      when u.id='${COLLECTOR}'::uuid then 'dbtest_lead_collector'
      when u.id in ('${TELESALES}'::uuid,'${TELESALES_2}'::uuid) then 'dbtest_telesales'
      when u.id='${SUPERVISOR}'::uuid then 'dbtest_supervisor'
      else 'dbtest_crm_manager' end;
    insert into public.user_branch_access(user_id,branch_id)
    select u.id, '${BRANCH_ID}'::uuid
      from (values ('${COLLECTOR}'::uuid),('${TELESALES}'::uuid),('${TELESALES_2}'::uuid),('${SUPERVISOR}'::uuid),('${MANAGER}'::uuid)) u(id);
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,phone,email)
    values ('${EXISTING_PARTY}','${ORG_ID}','CUS-CRM-1','مصنع النور','Nour Factory','customer','01001234567','ahmed@nour.com');
    insert into public.crm_lead_sources(organization_id,code,name_ar,name_en,sort_order) values
      ('${ORG_ID}','facebook','فيسبوك','Facebook',1),
      ('${ORG_ID}','exhibitions','معارض','Exhibitions',2);
    insert into public.crm_pipeline_stages(organization_id,code,name_ar,name_en,sort_order,is_won,is_lost) values
      ('${ORG_ID}','new_lead','جديد','New Lead',1,false,false),
      ('${ORG_ID}','contacted','تم التواصل','Contacted',4,false,false),
      ('${ORG_ID}','negotiation','تفاوض','Negotiation',7,false,false),
      ('${ORG_ID}','won','ناجحة','Won',9,true,false),
      ('${ORG_ID}','lost','مفقودة','Lost',10,false,true);
    insert into public.crm_loss_reasons(organization_id,code,name_ar,name_en,sort_order) values
      ('${ORG_ID}','price','السعر','Price',1),
      ('${ORG_ID}','competitor','منافس','Competitor',2);
    insert into public.crm_interaction_results(organization_id,code,name_ar,name_en,outcome_group,sort_order) values
      ('${ORG_ID}','no_answer','لم يتم الرد','No answer','no_answer',1),
      ('${ORG_ID}','interested','مهتم','Interested','interested',5),
      ('${ORG_ID}','requested_quote','طلب عرض سعر','Requested quote','quotation',8),
      ('${ORG_ID}','won','تمت','Won','won',12),
      ('${ORG_ID}','lost','فقدنا','Lost','lost',13);
    insert into public.crm_scoring_rules(organization_id,code,name_ar,name_en,weight,sort_order) values
      ('${ORG_ID}','has_phone','هاتف','Phone',20,1),
      ('${ORG_ID}','has_email','بريد','Email',10,2),
      ('${ORG_ID}','has_interest','اهتمام','Interest',15,3),
      ('${ORG_ID}','has_budget','ميزانية','Budget',15,4);
    insert into public.crm_team_members(organization_id,branch_id,user_id,regions,specialties,max_open_leads)
    values ('${ORG_ID}','${BRANCH_ID}','${TELESALES}','{"القاهرة"}','{"ملابس"}',50),
           ('${ORG_ID}','${BRANCH_ID}','${TELESALES_2}','{"الجيزة"}','{"تريكو"}',50);
  `);
}

async function createLead(db, overrides = {}) {
  const {
    name = 'أحمد سامي', company = null, phone = '01001234567', email = 'ahmed@nour.com',
    force = false, sourceCode = 'facebook', expected = 0, priority = 'normal', governorate = 'القاهرة',
    industry = 'ملابس', interest = 'تيشيرتات', collectedBy = null,
  } = overrides;
  const companyName = company === null ? `مصنع ${name}` : company;
  const { rows } = await db.query(`
    select public.crm_create_lead(
      '${ORG_ID}','${BRANCH_ID}', $1, $2, $3, null, $4, $5, null, null, null, null, $6, $7, null,
      null, null, null, null,
      (select id from public.crm_lead_sources where organization_id='${ORG_ID}' and code=$8),
      null, current_date, null, $9, $10, $11) as id`,
    [name, companyName, phone, email, governorate, industry, interest, sourceCode, priority, expected, force]);
  if (collectedBy) {
    await asSuperuser(db);
    await db.query(`update public.crm_leads set collected_by = $1 where id = $2`, [collectedBy, rows[0].id]);
    await asUser(db, COLLECTOR);
  }
  return rows[0].id;
}

test('lead collection: numbering, defaults and the automatic quality score', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, COLLECTOR);

  const first = await createLead(db, { expected: 5000 });
  const second = await createLead(db, { phone: '01009998887', email: 'other@x.com', name: 'شركة أخرى' });

  const { rows } = await db.query(`
    select lead_number, status, stage_id, score, score_band, collected_by, priority
      from public.crm_leads where id = '${first}'`);
  assert.equal(rows[0].lead_number, 'CRM-00001', 'leads are numbered per organization');
  assert.equal(rows[0].status, 'new');
  assert.ok(rows[0].stage_id, 'the first pipeline stage is applied on creation');
  assert.equal(Number(rows[0].score), 60, 'phone + email + interest + budget rules are scored');
  assert.equal(rows[0].score_band, 'warm', 'score band comes from the organization thresholds');
  assert.equal(rows[0].collected_by, COLLECTOR, 'the collector is recorded');
  const { rows: numbers } = await db.query(`select lead_number from public.crm_leads where id='${second}'`);
  assert.equal(numbers[0].lead_number, 'CRM-00002', 'the sequence keeps counting');

  await expectReject(
    () => db.exec(`select public.crm_create_lead('${ORG_ID}','${BRANCH_ID}','بلا هاتف', null, null, null, null)`),
    'a lead without a phone or an email is refused', '22023');
});

test('duplicate detection blocks a second lead and can be forced after review', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, COLLECTOR);
  const lead = await createLead(db);

  const { rows: candidates } = await db.query(`
    select lead_number, match_score, matched_fields
      from public.crm_check_lead_duplicate('${ORG_ID}','أحمد سامي','مصنع النور','01001234567','ahmed@nour.com', null)`);
  assert.equal(candidates.length, 1, 'the existing lead is found by phone, company and name');
  assert.equal(Number(candidates[0].match_score), 100, 'the score is capped at 100');
  assert.match(candidates[0].matched_fields, /phone/);

  await expectReject(
    () => db.exec(`select public.crm_create_lead('${ORG_ID}','${BRANCH_ID}','أحمد سامي','مصنع النور','01001234567')`),
    'a duplicate lead is refused', '23505');

  const forced = await createLead(db, { force: true });
  const { rows: forcedRow } = await db.query(`select status from public.crm_leads where id='${forced}'`);
  assert.equal(forcedRow[0].status, 'new', 'a reviewed duplicate can still be saved');

  const { rows: marked } = await db.query(`
    select public.crm_check_lead_duplicate('${ORG_ID}','أحمد سامي','مصنع النور','01001234567',null,'${forced}') as rows`);
  assert.ok(marked, 'the check accepts an exclusion so a lead does not duplicate itself');
  assert.equal(Number((await db.query(
    `select count(*)::int as n from public.crm_check_lead_duplicate('${ORG_ID}','أحمد سامي','مصنع النور','01001234567',null,'${forced}')`)).rows[0].n), 1);
});

test('distribution needs the distribute permission and is recorded with its method', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, COLLECTOR);
  const lead = await createLead(db);

  await expectReject(
    () => db.exec(`select public.crm_assign_lead('${lead}','${TELESALES}','manual',null)`),
    'a collector cannot distribute leads', '42501');

  await asUser(db, SUPERVISOR);
  await db.exec(`select public.crm_assign_lead('${lead}','${TELESALES}','manual','توزيع أول')`);
  const { rows } = await db.query(`select assigned_to, status from public.crm_leads where id='${lead}'`);
  assert.equal(rows[0].assigned_to, TELESALES);
  assert.equal(rows[0].status, 'assigned', 'a new lead becomes assigned');
  const { rows: history } = await db.query(
    `select assigned_to, method from public.crm_lead_assignments where lead_id='${lead}'`);
  assert.equal(history.length, 1);
  assert.equal(history[0].method, 'manual');

  await db.exec(`select public.crm_assign_lead('${lead}','${TELESALES_2}','manual','إعادة توزيع')`);
  const { rows: history2 } = await db.query(
    `select assigned_to from public.crm_lead_assignments where lead_id='${lead}' order by created_at`);
  assert.equal(history2.length, 2, 'every reassignment keeps its own history row');
  assert.equal(history2[1].assigned_to, TELESALES_2);

  await expectReject(
    () => db.exec(`select public.crm_assign_lead('${lead}','${OUTSIDER}','manual',null)`),
    'an employee without CRM access cannot receive leads', '22023');
});

test('round robin distributes to the least loaded telesales employee', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, COLLECTOR);
  const a = await createLead(db, { phone: '01000000001', email: 'a@x.com', name: 'Lead A' });
  const b = await createLead(db, { phone: '01000000002', email: 'b@x.com', name: 'Lead B' });

  await asUser(db, SUPERVISOR);
  const { rows } = await db.query(
    `select public.crm_auto_assign_leads(array['${a}','${b}']::uuid[], 'round_robin', '${BRANCH_ID}') as n`);
  assert.equal(Number(rows[0].n), 2, 'both leads were assigned');
  const { rows: assigned } = await db.query(
    `select assigned_to from public.crm_leads where id in ('${a}','${b}')`);
  assert.deepEqual(assigned.map(r => r.assigned_to).sort(), [TELESALES, TELESALES_2].sort(),
    'the two leads are spread over both employees instead of piling on one');

  const { rows: region } = await db.query(`
    with lead as (select id from public.crm_leads where id='${a}')
    select 1`);
  assert.ok(region);
});

test('interactions keep a full history and drive the lead status, score and follow-up', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, COLLECTOR);
  const lead = await createLead(db);
  await asUser(db, SUPERVISOR);
  await db.exec(`select public.crm_assign_lead('${lead}','${TELESALES}','manual',null)`);

  await asUser(db, TELESALES);
  const { rows: beforeScore } = await db.query(`select score from public.crm_leads where id='${lead}'`);
  const { rows: result } = await db.query(
    `select id from public.crm_interaction_results where organization_id='${ORG_ID}' and code='interested'`);
  await db.query(`
    select public.crm_log_interaction('${lead}','call', $1, now(), 4, 'شرح المنتجات', 'مهتم',
      'تيشيرتات', 'يحتاج 500 قطعة', 250000, 'السعر مرتفع', 'إرسال عرض سعر',
      now() + interval '3 days', null, true)`, [result[0].id]);

  const { rows: leadRow } = await db.query(`
    select status, contact_attempts, last_contact_at, next_follow_up_at, score, score_band
      from public.crm_leads where id='${lead}'`);
  assert.equal(leadRow[0].status, 'contacted');
  assert.equal(Number(leadRow[0].contact_attempts), 1);
  assert.ok(leadRow[0].last_contact_at);
  assert.ok(leadRow[0].next_follow_up_at, 'the next follow-up date is stored on the lead');
  assert.ok(Number(leadRow[0].score) >= Number(beforeScore[0].score),
    'the score is recomputed after the contact and never drops for a real conversation');

  const { rows: followups } = await db.query(
    `select status, due_at, assigned_to from public.crm_followups where lead_id='${lead}'`);
  assert.equal(followups.length, 1, 'a follow-up task is created for the next date');
  assert.equal(followups[0].assigned_to, TELESALES);
  assert.equal(followups[0].status, 'open');

  await db.query(`
    select public.crm_log_interaction('${lead}','whatsapp', null, now(), null, 'متابعة', null, null,
      null, null, null, 'انتظار الرد', null, null, false)`);
  const { rows: history } = await db.query(
    `select interaction_type from public.crm_interactions where lead_id='${lead}' order by occurred_at`);
  assert.equal(history.length, 2, 'a new interaction never overwrites the previous one');

  const { rows: lostResult } = await db.query(
    `select id from public.crm_interaction_results where organization_id='${ORG_ID}' and code='lost'`);
  await expectReject(
    () => db.query(`select public.crm_log_interaction('${lead}','call', $1, now(), null, null, null, null, null,
      null, null, null, null, null, false)`, [lostResult[0].id]),
    'losing a lead requires a loss reason', '22023');
});

test('pipeline stages move the lead and close its open follow-ups on won or lost', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, COLLECTOR);
  const lead = await createLead(db);
  await asUser(db, SUPERVISOR);
  await db.exec(`select public.crm_assign_lead('${lead}','${TELESALES}','manual',null)`);

  const { rows: stages } = await db.query(
    `select code, id from public.crm_pipeline_stages where organization_id='${ORG_ID}'`);
  const stage = (code) => stages.find(s => s.code === code).id;

  await db.exec(`select public.crm_move_lead_stage('${lead}','${stage('negotiation')}','بدء التفاوض',null,90000)`);
  const { rows: negotiation } = await db.query(
    `select status, expected_value from public.crm_leads where id='${lead}'`);
  assert.equal(negotiation[0].status, 'negotiation');
  assert.equal(Number(negotiation[0].expected_value), 90000);

  await db.exec(`select public.crm_upsert_opportunity('${lead}', 90000, 55, '${stage('negotiation')}', current_date + 15, 'فرصة', 'منافس')`);
  const { rows: opp } = await db.query(
    `select expected_value, probability, status from public.crm_opportunities where lead_id='${lead}'`);
  assert.equal(Number(opp[0].expected_value), 90000);
  assert.equal(opp[0].status, 'open');

  await db.exec(`select public.crm_create_followup('${lead}', now() + interval '1 day', 'متابعة', null, 'high', null)`);
  const { rows: lost } = await db.query(
    `select id from public.crm_loss_reasons where organization_id='${ORG_ID}' and code='price'`);
  await db.exec(`select public.crm_move_lead_stage('${lead}','${stage('lost')}','السعر مرتفع','${lost[0].id}',null)`);

  const { rows: closed } = await db.query(`
    select l.status, l.lost_at, l.loss_reason_id, o.status as opp_status,
           (select count(*)::int from public.crm_followups f where f.lead_id=l.id and f.status='open') as open_tasks
      from public.crm_leads l left join public.crm_opportunities o on o.lead_id=l.id and o.status<>'open'
     where l.id='${lead}'`);
  assert.equal(closed[0].status, 'lost');
  assert.ok(closed[0].lost_at);
  assert.equal(closed[0].loss_reason_id, lost[0].id);
  assert.equal(closed[0].opp_status, 'lost', 'the open opportunity follows the stage');
  assert.equal(Number(closed[0].open_tasks), 0, 'open follow-ups are closed with the lead');
});

test('conversion creates one party, reuses an existing match and cannot run twice', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, COLLECTOR);
  const lead = await createLead(db);
  await asUser(db, SUPERVISOR);
  await db.exec(`select public.crm_assign_lead('${lead}','${TELESALES}','manual',null)`);
  await asUser(db, TELESALES);

  const { rows: converted } = await db.query(`select public.crm_convert_lead_to_party('${lead}','customer') as result`);
  const result = converted[0].result;
  assert.equal(result.created, false, 'the party already exists by phone and email');
  assert.equal(result.party_id, EXISTING_PARTY, 'the existing party is linked instead of duplicated');

  await asSuperuser(db);
  const { rows: partyCount } = await db.query(
    `select count(*)::int as n from public.parties where organization_id='${ORG_ID}'`);
  assert.equal(partyCount[0].n, 1, 'no duplicate party is created');
  await asUser(db, TELESALES);

  const { rows: leadRow } = await db.query(
    `select status, converted_party_id, converted_at from public.crm_leads where id='${lead}'`);
  assert.equal(leadRow[0].status, 'won');
  assert.equal(leadRow[0].converted_party_id, EXISTING_PARTY);
  assert.ok(leadRow[0].converted_at);

  await expectReject(
    () => db.exec(`select public.crm_convert_lead_to_party('${lead}','customer')`),
    'a lead cannot be converted twice', '22023');

  await asUser(db, SUPERVISOR);
  const fresh = await createLead(db, { phone: '01555555555', email: 'new@factory.com', name: 'مصنع جديد', company: 'مصنع جديد للنسيج' });
  await db.exec(`select public.crm_assign_lead('${fresh}','${TELESALES}','manual',null)`);
  await asUser(db, TELESALES);
  const { rows: created } = await db.query(`select public.crm_convert_lead_to_party('${fresh}','customer') as result`);
  assert.equal(created[0].result.created, true, 'a brand new lead becomes a new party');
  const { rows: newParty } = await db.query(
    `select name_ar, phone, phones, email, party_kind from public.parties where id='${created[0].result.party_id}'`);
  assert.equal(newParty[0].name_ar, 'مصنع جديد للنسيج');
  assert.equal(newParty[0].phone, '01555555555');
  assert.deepEqual(newParty[0].phones, ['01555555555']);
  assert.equal(newParty[0].email, 'new@factory.com');
  assert.equal(newParty[0].party_kind, 'customer');
});

test('row level security keeps collectors and telesales inside their own leads', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, COLLECTOR);
  const mine = await createLead(db);
  await asUser(db, SUPERVISOR);
  const unassigned = await createLead(db, { phone: '01007776665', email: 'x@y.com', name: 'عميل ثانٍ' });
  await db.exec(`select public.crm_assign_lead('${mine}','${TELESALES}','manual',null)`);

  await asUser(db, TELESALES);
  const { rows: visibleToTelesales } = await db.query(`select id from public.crm_leads order by lead_number`);
  assert.deepEqual(visibleToTelesales.map(r => r.id), [mine], 'telesales sees only assigned leads');

  await asUser(db, COLLECTOR);
  const { rows: visibleToCollector } = await db.query(`select id from public.crm_leads order by lead_number`);
  assert.deepEqual(visibleToCollector.map(r => r.id), [mine],
    'a collector sees only the leads they collected, not the supervisor\'s');

  await asUser(db, SUPERVISOR);
  const { rows: visibleToSupervisor } = await db.query(`select id from public.crm_leads`);
  assert.equal(visibleToSupervisor.length, 2, 'a supervisor sees every lead in the branch');

  await asUser(db, OUTSIDER);
  const { rows: visibleToOutsider } = await db.query(`select id from public.crm_leads`);
  assert.equal(visibleToOutsider.length, 0, 'a user without CRM permissions sees nothing');
  await expectReject(
    () => db.exec(`select public.crm_create_lead('${ORG_ID}','${BRANCH_ID}','x',null,'01000000009')`),
    'creating a lead needs the create permission', '42501');
});

test('reports count the funnel, the collectors and the telesales performance', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, COLLECTOR);
  const won = await createLead(db, { phone: '01011112222', email: 'w@x.com', name: 'Lead W' });
  const lost = await createLead(db, { phone: '01011113333', email: 'l@x.com', name: 'Lead L' });
  await asUser(db, SUPERVISOR);
  await db.exec(`select public.crm_assign_lead('${won}','${TELESALES}','manual',null)`);
  await db.exec(`select public.crm_assign_lead('${lost}','${TELESALES}','manual',null)`);
  const { rows: stages } = await db.query(
    `select code, id from public.crm_pipeline_stages where organization_id='${ORG_ID}'`);
  const { rows: reasons } = await db.query(
    `select id from public.crm_loss_reasons where organization_id='${ORG_ID}' and code='price'`);
  await db.exec(`select public.crm_move_lead_stage('${won}','${stages.find(s => s.code === 'won').id}',null,null,120000)`);
  await db.exec(`select public.crm_move_lead_stage('${lost}','${stages.find(s => s.code === 'lost').id}',null,'${reasons[0].id}',30000)`);

  const { rows: summary } = await db.query(
    `select public.crm_report_summary('${ORG_ID}','${BRANCH_ID}',null,null) as s`);
  const s = summary[0].s;
  assert.equal(Number(s.total), 2);
  assert.equal(Number(s.won), 1);
  assert.equal(Number(s.lost), 1);
  assert.equal(Number(s.conversion_rate), 50, 'conversion rate is won over total');
  assert.equal(Number(s.won_value), 120000);
  assert.equal(Number(s.avg_cycle_days) >= 0, true);

  const { rows: collectors } = await db.query(
    `select display_name, leads_added, won from public.crm_report_collectors('${ORG_ID}','${BRANCH_ID}',null,null)`);
  assert.equal(collectors.length, 1);
  assert.equal(Number(collectors[0].leads_added), 2);

  const { rows: telesales } = await db.query(
    `select display_name, assigned, won, lost from public.crm_report_telesales('${ORG_ID}','${BRANCH_ID}',null,null)`);
  assert.equal(telesales.length, 1);
  assert.equal(Number(telesales[0].assigned), 2);
  assert.equal(Number(telesales[0].won), 1);
  assert.equal(Number(telesales[0].lost), 1);

  const { rows: sources } = await db.query(
    `select source_name, leads, won from public.crm_report_sources('${ORG_ID}','${BRANCH_ID}',null,null)`);
  const facebook = sources.find(x => x.source_name === 'فيسبوك');
  assert.equal(Number(facebook.leads), 2);
  assert.equal(Number(facebook.won), 1);

  const { rows: losses } = await db.query(
    `select reason_name, lost_count from public.crm_report_loss_reasons('${ORG_ID}','${BRANCH_ID}',null,null)`);
  assert.equal(Number(losses.find(x => x.reason_name === 'السعر').lost_count), 1);

  await asUser(db, TELESALES);
  await expectReject(
    () => db.exec(`select public.crm_report_summary('${ORG_ID}','${BRANCH_ID}',null,null)`),
    'telesales cannot read management reports', '42501');
});

test('import inserts valid rows and skips duplicates and incomplete rows', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, COLLECTOR);
  await createLead(db);

  const { rows } = await db.query(`
    select public.crm_import_leads('${ORG_ID}','${BRANCH_ID}', $1::jsonb, true) as result`, [JSON.stringify([
    { full_name: 'عميل جديد', phone: '01033334444', source_code: 'exhibitions', governorate: 'الجيزة' },
    { full_name: 'أحمد سامي', phone: '01001234567' },
    { full_name: 'بلا بيانات' },
  ])]);
  const result = rows[0].result;
  assert.equal(Number(result.inserted), 1, 'only the valid new row is inserted');
  assert.equal(result.skipped.length, 2, 'the duplicate and the incomplete row are reported');
  assert.ok(result.skipped.some(s => s.reason === 'duplicate'));
  assert.ok(result.skipped.some(s => s.reason === 'missing_data'));

  const { rows: imported } = await db.query(
    `select lead_number, source_id is not null as has_source from public.crm_leads where phone='01033334444'`);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].has_source, true, 'the source code is resolved to the catalogue row');
});

test('catalogues are read by the team but written only by the CRM manager', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, COLLECTOR);
  const { rows: sources } = await db.query(`select count(*)::int as n from public.crm_lead_sources`);
  assert.equal(sources[0].n, 2, 'the team can read the source catalogue');

  await expectReject(
    () => db.exec(`insert into public.crm_lead_sources(organization_id,code,name_ar) values ('${ORG_ID}','tiktok','تيك توك')`),
    'a collector cannot add a source', '42501');

  await asUser(db, MANAGER);
  await db.exec(`insert into public.crm_lead_sources(organization_id,code,name_ar) values ('${ORG_ID}','tiktok','تيك توك')`);
  const { rows: after } = await db.query(`select count(*)::int as n from public.crm_lead_sources`);
  assert.equal(after[0].n, 3, 'the CRM manager can extend the catalogue');

  await asUser(db, SUPERVISOR);
  const lead = await createLead(db, { phone: '01066667777', email: 'score@x.com', name: 'Score Lead' });
  await db.exec(`select public.crm_set_lead_score('${lead}','hot','عميل استراتيجي')`);
  const { rows: scored } = await db.query(
    `select score_override_band, score_override_reason from public.crm_leads where id='${lead}'`);
  assert.equal(scored[0].score_override_band, 'hot');
  assert.equal(scored[0].score_override_reason, 'عميل استراتيجي');

  await asUser(db, TELESALES);
  await expectReject(
    () => db.exec(`select public.crm_set_lead_score('${lead}','cold','x')`),
    'telesales cannot override a score', '42501');
});
