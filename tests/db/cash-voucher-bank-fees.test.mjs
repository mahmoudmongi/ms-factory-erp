import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb } from './harness.mjs';

const ORG_ID = randomUUID();
const BRANCH_ID = randomUUID();
const USER_ID = randomUUID();
const BANK_GL = randomUUID();
const CASH_GL = randomUUID();
const AR_GL = randomUUID();
const AP_GL = randomUUID();
const FEE_GL = randomUUID();
const EQUITY_GL = randomUUID();
const BANK = randomUUID();
const CASH_BOX = randomUUID();
const CUSTOMER = randomUUID();
const SUPPLIER = randomUUID();
const FUND_JOURNAL = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','FEETEST','اختبار الرسوم','Fees Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','FEE','فرع الرسوم','Fees Branch');
    insert into auth.users(id,email) values ('${USER_ID}','fees@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language)
    values ('${USER_ID}','Fees Tester','ar') on conflict (id) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('treasury.manage','إدارة الخزينة','Treasury manage') on conflict (code) do nothing;
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_fees','أمين خزينة رسوم','Fees Teller') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_fees' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_ID}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_fees';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER_ID}','${BRANCH_ID}');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${BANK_GL}','${ORG_ID}','1120','بنك','Bank','asset','debit'),
           ('${CASH_GL}','${ORG_ID}','1110','نقدية','Cash','asset','debit'),
           ('${AR_GL}','${ORG_ID}','1200','عملاء','Receivable','asset','debit'),
           ('${AP_GL}','${ORG_ID}','2100','موردون','Payable','liability','credit'),
           ('${FEE_GL}','${ORG_ID}','6130','رسوم مصرفية','Bank charges','expense','debit'),
           ('${EQUITY_GL}','${ORG_ID}','3100','رأس المال','Capital','equity','credit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.bank_accounts(id,branch_id,bank_code,bank_name_ar,bank_name_en,account_name,currency_code,gl_account_id)
    values ('${BANK}','${BRANCH_ID}','BANK-FEE','بنك الرسوم','Fees Bank','Fees Account','EGP','${BANK_GL}');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_ID}','CASH-FEE','خزينة الرسوم','Fees Cash','EGP','${CASH_GL}');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','FEE-2026-12','2026-12-01','2026-12-31','open');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CUSTOMER}','${ORG_ID}','CUS-FEE','عميل الرسوم','Fees Customer','customer'),
           ('${SUPPLIER}','${ORG_ID}','SUP-FEE','مورد الرسوم','Fees Supplier','supplier');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${FUND_JOURNAL}','${ORG_ID}','${BRANCH_ID}','J-FEE-OPEN','2026-12-01','funding');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${FUND_JOURNAL}','1120','${BANK_GL}',50000,0,'EGP'),
           ('${FUND_JOURNAL}','3100','${EQUITY_GL}',0,50000,'EGP');
  `);
}

async function lines(db, documentId) {
  const { rows } = await db.query(`
    select jl.account_code, jl.debit, jl.credit
    from public.journal_lines jl
    join public.cash_documents cd on cd.journal_id = jl.journal_id
    where cd.id = '${documentId}' order by jl.account_code`);
  return rows;
}

test('bank fees post as a separate expense without changing the voucher amount', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);

  const { rows: created } = await db.query(`
    select public.create_cash_document_draft(
      '${ORG_ID}','${BRANCH_ID}','receipt','CR-FEE-1','2026-12-20','${CUSTOMER}','bank',
      null,'${BANK}','EGP',1,1000,null,null,'[]'::jsonb) as id`);
  const receipt = created[0].id;
  await db.exec(`select public.set_cash_document_bank_fees('${receipt}',25)`);
  await db.exec(`select public.approve_cash_document('${receipt}')`);
  await db.exec(`select public.post_cash_document('${receipt}')`);

  const receiptLines = await lines(db, receipt);
  const bankLine = receiptLines.find(l => l.account_code === '1120');
  assert.equal(Number(bankLine.debit), 975, 'the bank is debited the net amount');
  assert.equal(receiptLines.find(l => l.account_code === '1200').credit, '1000.0000',
    'the party keeps the full settlement amount');
  assert.equal(Number(receiptLines.find(l => l.account_code === '6130').debit), 25,
    'the fee is a separate bank-charges expense');
  const dr = receiptLines.reduce((s, l) => s + Number(l.debit), 0);
  const cr = receiptLines.reduce((s, l) => s + Number(l.credit), 0);
  assert.equal(dr, cr, 'the receipt journal balances');

  const { rows: stored } = await db.query(
    `select amount, bank_fees, bank_fees_account_id from public.cash_documents where id='${receipt}'`);
  assert.equal(Number(stored[0].amount), 1000, 'the voucher amount is untouched');
  assert.equal(Number(stored[0].bank_fees), 25);
  assert.equal(stored[0].bank_fees_account_id, FEE_GL);

  const { rows: createdPayment } = await db.query(`
    select public.create_cash_document_draft(
      '${ORG_ID}','${BRANCH_ID}','payment','CP-FEE-1','2026-12-21','${SUPPLIER}','bank',
      null,'${BANK}','EGP',1,400,null,null,'[]'::jsonb) as id`);
  const payment = createdPayment[0].id;
  await db.exec(`select public.set_cash_document_bank_fees('${payment}',12.5)`);
  await db.exec(`select public.approve_cash_document('${payment}')`);
  await db.exec(`select public.post_cash_document('${payment}')`);

  const paymentLines = await lines(db, payment);
  assert.equal(Number(paymentLines.find(l => l.account_code === '1120').credit), 412.5,
    'the bank is credited the amount plus the fee');
  assert.equal(Number(paymentLines.find(l => l.account_code === '2100').debit), 400,
    'the supplier keeps the settlement amount');
  assert.equal(Number(paymentLines.find(l => l.account_code === '6130').debit), 12.5);
  const pdr = paymentLines.reduce((s, l) => s + Number(l.debit), 0);
  const pcr = paymentLines.reduce((s, l) => s + Number(l.credit), 0);
  assert.equal(pdr, pcr, 'the payment journal balances');
});

test('cash vouchers reject bank fees and the stored value can never be stale', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);

  const { rows: created } = await db.query(`
    select public.create_cash_document_draft(
      '${ORG_ID}','${BRANCH_ID}','receipt','CR-FEE-CASH','2026-12-20','${CUSTOMER}','cash',
      '${CASH_BOX}',null,'EGP',1,300,null,null,'[]'::jsonb) as id`);
  const id = created[0].id;

  await assert.rejects(
    () => db.exec(`select public.set_cash_document_bank_fees('${id}',5)`),
    /Bank fees apply to bank or wallet vouchers only/);

  await asSuperuser(db);
  await assert.rejects(
    () => db.exec(`update public.cash_documents set bank_fees = 5 where id='${id}'`),
    /cash_documents_bank_fees_cash_only/);
  // A negative fee is rejected by the column check as well (tested through the
  // RPC on a bank voucher below, where the cash-only rule does not fire first).
  await assert.rejects(
    () => db.exec(`update public.cash_documents set bank_fees = 5, payment_method = 'bank' where id='${id}'`),
    /cash_documents_check/);

  await asUser(db, USER_ID);
  const { rows: doc } = await db.query(
    `select bank_fees from public.cash_documents where id='${id}'`);
  assert.equal(Number(doc[0].bank_fees), 0);
});

test('bank fees are validated, editable on drafts and re-applied when a posted voucher is edited', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);

  const { rows: created } = await db.query(`
    select public.create_cash_document_draft(
      '${ORG_ID}','${BRANCH_ID}','receipt','CR-FEE-EDIT','2026-12-20','${CUSTOMER}','bank',
      null,'${BANK}','EGP',1,1000,null,null,'[]'::jsonb) as id`);
  const id = created[0].id;

  await assert.rejects(
    () => db.exec(`select public.set_cash_document_bank_fees('${id}',1001)`),
    /cannot exceed the voucher amount/);
  await assert.rejects(
    () => db.exec(`select public.set_cash_document_bank_fees('${id}',-2)`),
    /cannot be negative/);

  await db.exec(`select public.set_cash_document_bank_fees('${id}',30)`);
  await db.exec(`select public.set_cash_document_bank_fees('${id}',0)`);
  let doc = (await db.query(`select bank_fees, bank_fees_account_id from public.cash_documents where id='${id}'`)).rows[0];
  assert.equal(Number(doc.bank_fees), 0, 'a draft fee can be cleared');
  assert.equal(doc.bank_fees_account_id, null);

  await db.exec(`select public.set_cash_document_bank_fees('${id}',30)`);
  await db.exec(`select public.approve_cash_document('${id}')`);
  await db.exec(`select public.post_cash_document('${id}')`);
  await assert.rejects(
    () => db.exec(`select public.set_cash_document_bank_fees('${id}',40)`),
    /posted voucher editor/);

  await db.exec(`select public.edit_posted_cash_document(
    '${id}', null, null, null, null, '2026-12-20', 1000, null, null, 'fee corrected', 45)`);
  doc = (await db.query(`select amount, bank_fees, journal_id from public.cash_documents where id='${id}'`)).rows[0];
  assert.equal(Number(doc.bank_fees), 45, 'the posted editor stores the new fee');
  assert.equal(Number(doc.amount), 1000);

  const edited = await lines(db, id);
  assert.equal(Number(edited.find(l => l.account_code === '1120').debit), 955,
    'the adjusted journal debits the bank net of the new fee');
  assert.equal(Number(edited.find(l => l.account_code === '6130').debit), 45);
  const dr = edited.reduce((s, l) => s + Number(l.debit), 0);
  const cr = edited.reduce((s, l) => s + Number(l.credit), 0);
  assert.equal(dr, cr, 'the adjusted journal balances');
  assert.equal(edited.filter(l => l.account_code === '6130').length, 1,
    'the fee is charged once, never duplicated');
});
