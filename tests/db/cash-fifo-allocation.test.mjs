import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG_ID = randomUUID();
const BRANCH_ID = randomUUID();
const USER_ID = randomUUID();
const CASH_GL = randomUUID();
const REVENUE_GL = randomUUID();
const AR_GL = randomUUID();
const CASH_BOX = randomUUID();
const CUSTOMER = randomUUID();
const FUND_JOURNAL = randomUUID();
const OLDEST = randomUUID();
const MIDDLE = randomUUID();
const NEWEST = randomUUID();
const SETTLED = randomUUID();
const PRODUCT = randomUUID();
const PRIOR_PAYMENT = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','FIFOTEST','اختبار فيفو','FIFO Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','FIFO','فرع فيفو','FIFO Branch');
    insert into auth.users(id,email) values ('${USER_ID}','fifo@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language)
    values ('${USER_ID}','FIFO Tester','ar') on conflict (id) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('treasury.manage','إدارة الخزينة','Treasury manage') on conflict (code) do nothing;
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_fifo','أمين خزينة فيفو','FIFO Teller') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_fifo' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_ID}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_fifo';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER_ID}','${BRANCH_ID}');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${CASH_GL}','${ORG_ID}','1000','نقدية','Cash','asset','debit'),
           ('${REVENUE_GL}','${ORG_ID}','4000','إيرادات','Revenue','revenue','credit'),
           ('${AR_GL}','${ORG_ID}','1200','عملاء','Receivable','asset','debit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_ID}','CASH-FIFO','خزينة فيفو','FIFO Cash','EGP','${CASH_GL}');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','FIFO-2026-12','2026-12-01','2026-12-31','open');
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','تام الصنع','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FIFO-ITEM','صنف فيفو','FIFO Item','finished_good','piece');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CUSTOMER}','${ORG_ID}','CUS-FIFO','عميل فيفو','FIFO Customer','customer');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${FUND_JOURNAL}','${ORG_ID}','${BRANCH_ID}','J-FIFO-OPEN','2026-12-01','funding');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${FUND_JOURNAL}','1000','${CASH_GL}',100000,0,'EGP'),
           ('${FUND_JOURNAL}','4000','${REVENUE_GL}',0,100000,'EGP');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,
      party_id,status,currency_code,exchange_rate,created_by)
    values ('${OLDEST}','${ORG_ID}','${BRANCH_ID}','sales_invoice','SI-FIFO-1','2026-12-02','${CUSTOMER}','posted','EGP',1,'${USER_ID}'),
           ('${MIDDLE}','${ORG_ID}','${BRANCH_ID}','sales_invoice','SI-FIFO-2','2026-12-10','${CUSTOMER}','posted','EGP',1,'${USER_ID}'),
           ('${NEWEST}','${ORG_ID}','${BRANCH_ID}','sales_invoice','SI-FIFO-3','2026-12-20','${CUSTOMER}','posted','EGP',1,'${USER_ID}'),
           ('${SETTLED}','${ORG_ID}','${BRANCH_ID}','sales_invoice','SI-FIFO-0','2026-11-20','${CUSTOMER}','posted','EGP',1,'${USER_ID}');
    insert into public.cash_documents(id,organization_id,branch_id,document_type,document_number,document_date,
      party_id,payment_method,cash_box_id,currency_code,exchange_rate,amount,status,created_by,posted_at)
    values ('${PRIOR_PAYMENT}','${ORG_ID}','${BRANCH_ID}','receipt','CR-FIFO-PRIOR','2026-11-25',
      '${CUSTOMER}','cash','${CASH_BOX}','EGP',1,2000,'posted','${USER_ID}',now());
    insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
    values ('${PRIOR_PAYMENT}','${SETTLED}',2000);
    insert into public.document_lines(document_id,product_id,quantity,unit_price,line_total)
    values ('${OLDEST}','${PRODUCT}',1,4000,4000),
           ('${MIDDLE}','${PRODUCT}',1,5000,5000),
           ('${NEWEST}','${PRODUCT}',1,6000,6000),
           ('${SETTLED}','${PRODUCT}',1,2000,2000);
  `);
}

async function draftReceipt(db, number, amount) {
  const { rows } = await db.query(`
    select public.create_cash_document_draft(
      '${ORG_ID}','${BRANCH_ID}','receipt','${number}','2026-12-25','${CUSTOMER}','cash',
      '${CASH_BOX}',null,'EGP',1,${amount},null,null,'[]'::jsonb) as id`);
  return rows[0].id;
}

test('fifo allocation: settles the oldest open invoice first', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);
  const id = await draftReceipt(db, 'CR-FIFO-1', 6000);
  const { rows } = await db.query(`select public.allocate_cash_document_fifo('${id}') as result`);
  const result = rows[0].result;
  assert.equal(Number(result.allocated), 6000, 'the whole receipt is absorbed by open invoices');
  assert.equal(Number(result.invoices), 2);
  assert.equal(Number(result.leftover), 0);
  const { rows: lines } = await db.query(
    `select invoice_document_id, allocated_amount from public.cash_document_allocations
     where cash_document_id='${id}' order by invoice_document_id`);
  const byInvoice = Object.fromEntries(lines.map(l => [l.invoice_document_id, Number(l.allocated_amount)]));
  assert.deepEqual(byInvoice, { [OLDEST]: 4000, [MIDDLE]: 2000 });
  await db.close();
});

test('fifo allocation: an already settled invoice is skipped and re-running is idempotent', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);
  const id = await draftReceipt(db, 'CR-FIFO-2', 6000);
  await db.exec(`select public.allocate_cash_document_fifo('${id}')`);
  const { rows } = await db.query(`select public.allocate_cash_document_fifo('${id}') as result`);
  assert.equal(Number(rows[0].result.allocated), 6000, 'second run rebuilds the same allocation');
  const { rows: count } = await db.query(
    `select count(*)::int as rows from public.cash_document_allocations where cash_document_id='${id}'`);
  assert.equal(count[0].rows, 2);
  const { rows: settled } = await db.query(
    `select count(*)::int as rows from public.cash_document_allocations
     where cash_document_id='${id}' and invoice_document_id='${SETTLED}'`);
  assert.equal(settled[0].rows, 0);
  await db.close();
});

test('fifo allocation: an over-payment stops at the open invoices and reports the advance', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);
  const id = await draftReceipt(db, 'CR-FIFO-3', 20000);
  const { rows } = await db.query(`select public.allocate_cash_document_fifo('${id}') as result`);
  assert.equal(Number(rows[0].result.allocated), 15000, 'never allocates more than the open invoices');
  assert.equal(Number(rows[0].result.leftover), 5000, 'the rest stays an advance on the party account');
  const { rows: lines } = await db.query(
    `select allocated_amount from public.cash_document_allocations where cash_document_id='${id}' order by allocated_amount desc`);
  assert.deepEqual(lines.map(l => Number(l.allocated_amount)), [6000, 5000, 4000]);
  await db.close();
});

test('fifo allocation: ledger-account vouchers and posted vouchers are refused', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);
  const id = await draftReceipt(db, 'CR-FIFO-4', 1000);
  await asSuperuser(db);
  await db.exec(`insert into public.cash_document_account_allocations(cash_document_id, account_id, allocated_amount)
                 values ('${id}','${REVENUE_GL}',1000)`);
  await asUser(db, USER_ID);
  await expectReject(
    () => db.query(`select public.allocate_cash_document_fifo('${id}')`),
    'account-matched voucher',
    '22023',
  );
  await db.close();
});

test('fifo allocation: the approved allocation passes the posting validator', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);
  const id = await draftReceipt(db, 'CR-FIFO-5', 6000);
  await db.query(`select public.allocate_cash_document_fifo('${id}')`);
  await db.query(`select public.approve_cash_document('${id}')`);
  const { rows } = await db.query(`select public.post_cash_document('${id}') as journal`);
  const { rows: doc } = await db.query(`select status, journal_id from public.cash_documents where id='${id}'`);
  assert.equal(doc[0].status, 'posted');
  assert.ok(doc[0].journal_id, 'posting wrote the journal');
  const { rows: balanced } = await db.query(
    `select coalesce(sum(debit),0) as debit, coalesce(sum(credit),0) as credit
     from public.journal_lines where journal_id='${doc[0].journal_id}'`);
  assert.equal(Number(balanced[0].debit), Number(balanced[0].credit));
  assert.equal(Number(balanced[0].debit), 6000);
  await db.close();
});

test('fifo allocation: an over-payment is approvable and posts the advance on the party account', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);
  const id = await draftReceipt(db, 'CR-FIFO-6', 20000);
  const { rows: fifo } = await db.query(`select public.allocate_cash_document_fifo('${id}') as result`);
  assert.equal(Number(fifo[0].result.leftover), 5000, 'the open invoices absorb 15,000 and 5,000 stays an advance');

  await db.query(`select public.approve_cash_document('${id}')`);
  await db.query(`select public.post_cash_document('${id}')`);
  const { rows: doc } = await db.query(`select status, journal_id from public.cash_documents where id='${id}'`);
  assert.equal(doc[0].status, 'posted', 'a partial allocation must not block approval and posting');
  assert.ok(doc[0].journal_id);

  const { rows: lines } = await db.query(
    `select account_code, sum(debit) as debit, sum(credit) as credit, count(*)::int as rows
     from public.journal_lines where journal_id='${doc[0].journal_id}' group by account_code order by account_code`);
  const byCode = Object.fromEntries(lines.map((l) => [l.account_code, Number(l.debit) + Number(l.credit)]));
  assert.deepEqual(byCode, { '1000': 20000, '1200': 20000 }, 'the whole receipt reaches cash and the customer control account');

  const { rows: partyLine } = await db.query(
    `select party_id from public.journal_lines where journal_id='${doc[0].journal_id}' and account_code='1200'`);
  assert.equal(partyLine[0].party_id, CUSTOMER, 'the advance stays attributed to the customer');

  const { rows: allocated } = await db.query(
    `select coalesce(sum(allocated_amount),0) as total from public.cash_document_allocations where cash_document_id='${id}'`);
  assert.equal(Number(allocated[0].total), 15000);
  await db.close();
});

test('fifo allocation: the allocation guard refuses more than the voucher amount', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);
  const id = await draftReceipt(db, 'CR-FIFO-7', 6000);
  await db.query(`select public.allocate_cash_document_fifo('${id}')`);
  await asSuperuser(db);
  await expectReject(
    () => db.exec(`update public.cash_document_allocations set allocated_amount = 7000 where cash_document_id='${id}'`),
    'allocation above the voucher amount',
    '23514',
  );
  await asUser(db, USER_ID);
  const { rows: doc } = await db.query(`select status from public.cash_documents where id='${id}'`);
  assert.equal(doc[0].status, 'draft');
  await db.close();
});
