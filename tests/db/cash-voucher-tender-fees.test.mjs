import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb } from './harness.mjs';

const ORG_ID = randomUUID();
const BRANCH_ID = randomUUID();
const USER_ID = randomUUID();
const BANK_GL = randomUUID();
const BANK2_GL = randomUUID();
const CASH_GL = randomUUID();
const AR_GL = randomUUID();
const FEE_GL = randomUUID();
const EQUITY_GL = randomUUID();
const BANK = randomUUID();
const BANK2 = randomUUID();
const CASH_BOX = randomUUID();
const CUSTOMER = randomUUID();
const FUND_JOURNAL = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','TFEETEST','اختبار رسوم المصادر','Tender Fees Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','TFEE','فرع رسوم المصادر','Tender Fees Branch');
    insert into auth.users(id,email) values ('${USER_ID}','tenderfees@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language)
    values ('${USER_ID}','Tender Fees Tester','ar') on conflict (id) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('treasury.manage','إدارة الخزينة','Treasury manage') on conflict (code) do nothing;
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_tender_fees','أمين خزينة مصادر','Tender Fees Teller') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_tender_fees' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_ID}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_tender_fees';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER_ID}','${BRANCH_ID}');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${BANK_GL}','${ORG_ID}','1120','بنك أول','First bank','asset','debit'),
           ('${BANK2_GL}','${ORG_ID}','1121','بنك ثاني','Second bank','asset','debit'),
           ('${CASH_GL}','${ORG_ID}','1110','نقدية','Cash','asset','debit'),
           ('${AR_GL}','${ORG_ID}','1200','عملاء','Receivable','asset','debit'),
           ('${FEE_GL}','${ORG_ID}','6130','رسوم مصرفية','Bank charges','expense','debit'),
           ('${EQUITY_GL}','${ORG_ID}','3100','رأس المال','Capital','equity','credit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.bank_accounts(id,branch_id,bank_code,bank_name_ar,bank_name_en,account_name,currency_code,gl_account_id)
    values ('${BANK}','${BRANCH_ID}','BANK-A','بنك أول','First Bank','A','EGP','${BANK_GL}'),
           ('${BANK2}','${BRANCH_ID}','BANK-B','بنك ثاني','Second Bank','B','EGP','${BANK2_GL}');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_ID}','CASH-T','خزينة','Cash','EGP','${CASH_GL}');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','TFEE-2026-12','2026-12-01','2026-12-31','open');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CUSTOMER}','${ORG_ID}','CUS-T','عميل','Customer','customer');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${FUND_JOURNAL}','${ORG_ID}','${BRANCH_ID}','J-TFEE-OPEN','2026-12-01','funding');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${FUND_JOURNAL}','1120','${BANK_GL}',50000,0,'EGP'),
           ('${FUND_JOURNAL}','1121','${BANK2_GL}',50000,0,'EGP'),
           ('${FUND_JOURNAL}','3100','${EQUITY_GL}',0,100000,'EGP');
  `);
}

async function lines(db, documentId) {
  const { rows } = await db.query(`
    select jl.account_code, jl.debit, jl.credit
    from public.journal_lines jl
    join public.cash_documents cd on cd.journal_id = jl.journal_id
    where cd.id = '${documentId}' order by jl.account_code, jl.debit desc`);
  return rows;
}

async function createMultiTender(db, number, tenders) {
  const { rows } = await db.query(`
    select public.create_cash_document_multi_tender_draft(
      '${ORG_ID}','${BRANCH_ID}','receipt','${number}','2026-12-20','${CUSTOMER}',
      'EGP',1,1500,null,null,'[]'::jsonb,'${JSON.stringify(tenders)}'::jsonb) as id`);
  return rows[0].id;
}

test('each bank source carries its own fee and posts its own 6130 line', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);

  const id = await createMultiTender(db, 'CR-TFEE-1', [
    { payment_method: 'bank', cash_box_id: null, bank_account_id: BANK, currency_code: 'EGP', exchange_rate: 1, amount: 1000, reference_number: 'R1', bank_fees: 12 },
    { payment_method: 'bank', cash_box_id: null, bank_account_id: BANK2, currency_code: 'EGP', exchange_rate: 1, amount: 500, reference_number: 'R2', bank_fees: 7 },
  ]);

  const stored = (await db.query(
    `select t.amount, t.bank_fees, t.bank_account_id from public.cash_document_tenders t
     where t.cash_document_id='${id}' order by t.created_at, t.id`)).rows;
  assert.equal(stored.length, 2);
  assert.deepEqual(stored.map(r => Number(r.bank_fees)).sort((a, b) => a - b), [7, 12]);
  const doc = (await db.query(`select amount, bank_fees from public.cash_documents where id='${id}'`)).rows[0];
  assert.equal(Number(doc.amount), 1500, 'the voucher keeps the gross amount');
  assert.equal(Number(doc.bank_fees), 19, 'the document mirrors the sum of the source fees');

  await db.exec(`select public.approve_cash_document('${id}')`);
  await db.exec(`select public.post_cash_document('${id}')`);

  const posted = await lines(db, id);
  assert.equal(Number(posted.find(l => l.account_code === '1120').debit), 988,
    'the first bank is debited its own amount net of its own fee');
  assert.equal(Number(posted.find(l => l.account_code === '1121').debit), 493,
    'the second bank is debited its own amount net of its own fee');
  assert.equal(Number(posted.find(l => l.account_code === '1200').credit), 1500,
    'the customer keeps the full settlement amount');
  const fees = posted.filter(l => l.account_code === '6130').map(l => Number(l.debit)).sort((a, b) => a - b);
  assert.deepEqual(fees, [7, 12], 'one bank-charges line per source, no doubling');
  const dr = posted.reduce((s, l) => s + Number(l.debit), 0);
  const cr = posted.reduce((s, l) => s + Number(l.credit), 0);
  assert.equal(dr, cr, 'the journal balances');
});

test('a cash source never carries a fee while its bank sibling keeps its own', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);

  const id = await createMultiTender(db, 'CR-TFEE-2', [
    { payment_method: 'cash', cash_box_id: CASH_BOX, bank_account_id: null, currency_code: 'EGP', exchange_rate: 1, amount: 900, reference_number: null, bank_fees: 0 },
    { payment_method: 'bank', cash_box_id: null, bank_account_id: BANK, currency_code: 'EGP', exchange_rate: 1, amount: 600, reference_number: 'R3', bank_fees: 15 },
  ]);
  await db.exec(`select public.approve_cash_document('${id}')`);
  await db.exec(`select public.post_cash_document('${id}')`);

  const posted = await lines(db, id);
  assert.equal(Number(posted.find(l => l.account_code === '1110').debit), 900,
    'the cash box is debited in full');
  assert.equal(Number(posted.find(l => l.account_code === '1120').debit), 585,
    'only the bank source absorbs its fee');
  assert.equal(Number(posted.find(l => l.account_code === '6130').debit), 15);

  await asUser(db, USER_ID);
  const cashTender = (await db.query(
    `select id from public.cash_document_tenders where cash_document_id='${id}' and payment_method='cash'`)).rows[0];
  await assert.rejects(
    () => db.exec(`select public.set_cash_document_tender_bank_fees('${cashTender.id}',3)`),
    /posted voucher editor/);
});

test('a source fee above its own amount is rejected and drafts can still be corrected', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);

  const id = await createMultiTender(db, 'CR-TFEE-3', [
    { payment_method: 'bank', cash_box_id: null, bank_account_id: BANK, currency_code: 'EGP', exchange_rate: 1, amount: 1000, reference_number: null, bank_fees: 0 },
    { payment_method: 'bank', cash_box_id: null, bank_account_id: BANK2, currency_code: 'EGP', exchange_rate: 1, amount: 500, reference_number: null, bank_fees: 0 },
  ]);
  const second = (await db.query(
    `select id from public.cash_document_tenders
     where cash_document_id='${id}' and amount=500`)).rows[0];

  await assert.rejects(
    () => db.exec(`select public.set_cash_document_tender_bank_fees('${second.id}',501)`),
    /cannot exceed the bank source amount/);
  await assert.rejects(
    () => db.exec(`select public.set_cash_document_tender_bank_fees('${second.id}',-1)`),
    /cannot be negative/);

  await db.exec(`select public.set_cash_document_tender_bank_fees('${second.id}',40)`);
  let doc = (await db.query(`select bank_fees, bank_fees_account_id from public.cash_documents where id='${id}'`)).rows[0];
  assert.equal(Number(doc.bank_fees), 40, 'the document mirror follows the edited source');
  assert.equal(doc.bank_fees_account_id, FEE_GL);

  await db.exec(`select public.set_cash_document_tender_bank_fees('${second.id}',0)`);
  doc = (await db.query(`select bank_fees, bank_fees_account_id from public.cash_documents where id='${id}'`)).rows[0];
  assert.equal(Number(doc.bank_fees), 0, 'clearing the last source fee clears the mirror');
  assert.equal(doc.bank_fees_account_id, null);
});

test('a document-level fee with fee-less sources still posts on the first bank source', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);

  const { rows } = await db.query(`
    select public.create_cash_document_draft(
      '${ORG_ID}','${BRANCH_ID}','receipt','CR-TFEE-LEGACY','2026-12-20','${CUSTOMER}','bank',
      null,'${BANK}','EGP',1,1000,null,null,'[]'::jsonb) as id`);
  const id = rows[0].id;
  await db.exec(`select public.set_cash_document_bank_fees('${id}',25)`);
  await db.exec(`select public.approve_cash_document('${id}')`);
  await db.exec(`select public.post_cash_document('${id}')`);

  const posted = await lines(db, id);
  assert.equal(Number(posted.find(l => l.account_code === '1120').debit), 975);
  assert.equal(Number(posted.find(l => l.account_code === '6130').debit), 25);
  const dr = posted.reduce((s, l) => s + Number(l.debit), 0);
  const cr = posted.reduce((s, l) => s + Number(l.credit), 0);
  assert.equal(dr, cr, 'the legacy path still balances and posts one fee line');
});
