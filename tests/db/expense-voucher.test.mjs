import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG_ID = randomUUID();
const BRANCH_ID = randomUUID();
const USER_ID = randomUUID();
const CASH_ID = randomUUID();
const REVENUE_ID = randomUUID();
const SHIPPING_ID = randomUUID();
const MISC_ID = randomUUID();
const CONTROL_ID = randomUUID();
const CASH_BOX = randomUUID();
const WIP_ID = randomUUID();
const FG_ID = randomUUID();
const WASTE_ID = randomUUID();
const VARIANCE_ID = randomUUID();
const AP_ID = randomUUID();
const PRODUCT_ID = randomUUID();
const WAREHOUSE_ID = randomUUID();
const SUPPLIER_ID = randomUUID();
const FUND_JOURNAL = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','EXPTEST','اختبار مصروف','Expense Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','EXP','فرع مصروف','Expense Branch');
    insert into auth.users(id,email) values ('${USER_ID}','expense@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language)
    values ('${USER_ID}','Expense Tester','ar') on conflict (id) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('subcontracting.manage','إدارة التعهيد','Subcontracting manage') on conflict (code) do nothing;
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_expense','محاسب مصروف','Expense Accountant') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_expense' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_ID}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_expense';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER_ID}','${BRANCH_ID}');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${CASH_ID}','${ORG_ID}','1000','نقدية','Cash','asset','debit'),
           ('${REVENUE_ID}','${ORG_ID}','4000','إيرادات أخرى','Other Revenue','revenue','credit'),
           ('${SHIPPING_ID}','${ORG_ID}','5100','شحن','Shipping','expense','debit'),
           ('${MISC_ID}','${ORG_ID}','5990','نثريات','Miscellaneous','expense','debit'),
           ('${CONTROL_ID}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${WIP_ID}','${ORG_ID}','1310','إنتاج تحت التشغيل','WIP','asset','debit'),
           ('${FG_ID}','${ORG_ID}','1320','مخزون تام الصنع','Finished Goods','asset','debit'),
           ('${WASTE_ID}','${ORG_ID}','7300','هالك التصنيع','Manufacturing Waste','expense','debit'),
           ('${VARIANCE_ID}','${ORG_ID}','7350','تباين تكلفة المبيعات','Late Cost Variance','expense','debit'),
           ('${AP_ID}','${ORG_ID}','2210','مستحقات التعهيد','Subcontract Accrual','liability','credit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_ID}','CASH-EXP','خزينة مصروف','Expense Cash','EGP','${CASH_ID}');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','EXP-2026-12','2026-12-01','2026-12-31','open');
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','تام الصنع','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${PRODUCT_ID}','${ORG_ID}','FG-EXP','منتج اختبار','Test Product','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE_ID}','${BRANCH_ID}','WH-EXP','مخزن اختبار','Test Warehouse','finished_goods');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${SUPPLIER_ID}','${ORG_ID}','SUP-EXP','متعاقد اختبار','Test Subcontractor','subcontractor');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${FUND_JOURNAL}','${ORG_ID}','${BRANCH_ID}','J-EXP-OPEN','2026-12-02','funding');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${FUND_JOURNAL}','1000','${CASH_ID}',100000,0,'EGP'),
           ('${FUND_JOURNAL}','4000','${REVENUE_ID}',0,100000,'EGP');
  `);
}

async function openDb() {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);
  return db;
}

test('expense voucher: creates a party-less draft charged to multiple accounts', async () => {
  const db = await openDb();
  const allocations = JSON.stringify([
    { account_id: SHIPPING_ID, allocated_amount: 100, memo: 'Shipping' },
    { account_id: MISC_ID, allocated_amount: 50, memo: 'Misc' },
  ]);
  const { rows } = await db.query(`
    select public.create_expense_voucher_draft(
      '${ORG_ID}','${BRANCH_ID}','payment','CP-EXP-1','2026-12-16','cash',
      '${CASH_BOX}',null,'EGP',1,150,'REF-1','Shipping and misc','${allocations}'::jsonb
    ) as id
  `);
  const id = rows[0].id;
  const { rows: docs } = await db.query(`select * from public.cash_documents where id='${id}'`);
  assert.equal(docs.length, 1);
  assert.equal(docs[0].party_id, null, 'expense voucher must not require a party');
  assert.equal(Number(docs[0].amount), 150);
  assert.equal(docs[0].status, 'draft');
  const { rows: lines } = await db.query(
    `select account_id, allocated_amount from public.cash_document_account_allocations where cash_document_id='${id}' order by allocated_amount desc`);
  assert.equal(lines.length, 2);
  assert.equal(lines.reduce((sum, line) => sum + Number(line.allocated_amount), 0), 150);
  await db.close();
});

test('expense voucher: allocations must equal the voucher amount', async () => {
  const db = await openDb();
  const allocations = JSON.stringify([{ account_id: SHIPPING_ID, allocated_amount: 90 }]);
  await expectReject(
    () => db.query(`
      select public.create_expense_voucher_draft(
        '${ORG_ID}','${BRANCH_ID}','payment','CP-EXP-2','2026-12-16','cash',
        '${CASH_BOX}',null,'EGP',1,100,null,null,'${allocations}'::jsonb
      )`),
    'mismatched expense allocation',
    '23514',
  );
  await db.close();
});

test('expense voucher: control accounts are rejected', async () => {
  const db = await openDb();
  const allocations = JSON.stringify([{ account_id: CONTROL_ID, allocated_amount: 100 }]);
  await expectReject(
    () => db.query(`
      select public.create_expense_voucher_draft(
        '${ORG_ID}','${BRANCH_ID}','payment','CP-EXP-3','2026-12-16','cash',
        '${CASH_BOX}',null,'EGP',1,100,null,null,'${allocations}'::jsonb
      )`),
    'receivable control account',
    '22023',
  );
  await db.close();
});

test('expense voucher: multi-account payment approves and posts balance to allocated expense accounts', async () => {
  const db = await openDb();
  const FUND = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${FUND}','${ORG_ID}','${BRANCH_ID}','J-EXP-FUND','2026-12-02','funding');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${FUND}','1000','${CASH_ID}',1000,0,'EGP'),
           ('${FUND}','4000','${REVENUE_ID}',0,1000,'EGP');
  `);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND}')`);
  const allocations = JSON.stringify([
    { account_id: SHIPPING_ID, allocated_amount: 100, memo: 'Shipping' },
    { account_id: MISC_ID, allocated_amount: 50, memo: 'Misc' },
  ]);
  const { rows } = await db.query(`
    select public.create_expense_voucher_draft(
      '${ORG_ID}','${BRANCH_ID}','payment','CP-EXP-POST','2026-12-16','cash',
      '${CASH_BOX}',null,'EGP',1,150,'REF-POST','Shipping and misc paid','${allocations}'::jsonb
    ) as id
  `);
  const id = rows[0].id;
  await db.exec(`select public.approve_cash_document('${id}')`);
  await db.exec(`select public.post_cash_document('${id}')`);
  await asSuperuser(db);
  const doc = await db.query(`select status, journal_id, party_id from public.cash_documents where id='${id}'`);
  assert.equal(doc.rows[0].status, 'posted');
  assert.equal(doc.rows[0].party_id, null);
  assert.ok(doc.rows[0].journal_id);
  const lines = await db.query(`
    select account_code, debit, credit, description from public.journal_lines
    where journal_id='${doc.rows[0].journal_id}' order by account_code
  `);
  assert.equal(lines.rows.length, 3);
  const byCode = Object.fromEntries(lines.rows.map(row => [row.account_code, row]));
  assert.equal(Number(byCode['5100'].debit), 100);
  assert.equal(Number(byCode['5100'].credit), 0);
  assert.equal(byCode['5100'].description, 'Shipping');
  assert.equal(Number(byCode['5990'].debit), 50);
  assert.equal(byCode['5990'].description, 'Misc');
  assert.equal(Number(byCode['1000'].debit), 0);
  assert.equal(Number(byCode['1000'].credit), 150);
  const totals = lines.rows.reduce((acc, row) => ({
    debit: acc.debit + Number(row.debit),
    credit: acc.credit + Number(row.credit),
  }), { debit: 0, credit: 0 });
  assert.equal(totals.debit, totals.credit);
  assert.equal(totals.debit, 150);
  await db.close();
});

test('expense voucher: party-less receipt posts credit to the allocated income account', async () => {
  const db = await openDb();
  const allocations = JSON.stringify([
    { account_id: MISC_ID, allocated_amount: 40, memo: 'Misc income' },
  ]);
  const { rows } = await db.query(`
    select public.create_expense_voucher_draft(
      '${ORG_ID}','${BRANCH_ID}','receipt','CR-EXP-POST','2026-12-16','cash',
      '${CASH_BOX}',null,'EGP',1,40,null,'Misc income received','${allocations}'::jsonb
    ) as id
  `);
  const id = rows[0].id;
  await db.exec(`select public.approve_cash_document('${id}')`);
  await db.exec(`select public.post_cash_document('${id}')`);
  await asSuperuser(db);
  const doc = await db.query(`select status, journal_id from public.cash_documents where id='${id}'`);
  assert.equal(doc.rows[0].status, 'posted');
  const lines = await db.query(`
    select account_code, debit, credit from public.journal_lines
    where journal_id='${doc.rows[0].journal_id}' order by account_code
  `);
  const byCode = Object.fromEntries(lines.rows.map(row => [row.account_code, row]));
  assert.equal(Number(byCode['1000'].debit), 40);
  assert.equal(Number(byCode['1000'].credit), 0);
  assert.equal(Number(byCode['5990'].debit), 0);
  assert.equal(Number(byCode['5990'].credit), 40);
  await db.close();
});

test('cost-order voucher: production payment posts cost journal, ledger entry and register link', async () => {
  const db = await openDb();
  const ORDER = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
    values ('${ORDER}','${ORG_ID}','${BRANCH_ID}','PO-COST-1','${PRODUCT_ID}',10,'in_progress');
  `);
  await asUser(db, USER_ID);
  // Cost order and account allocations cannot be mixed at creation.
  await expectReject(
    () => db.query(`
      select public.create_expense_voucher_draft(
        '${ORG_ID}','${BRANCH_ID}','payment','CP-COST-BAD','2026-12-16','cash',
        '${CASH_BOX}',null,'EGP',1,250,null,null,
        '[{"account_id":"${SHIPPING_ID}","allocated_amount":250}]'::jsonb,'${ORDER}'::uuid,null
      )`),
    'order plus account allocation must be rejected',
    '22023',
  );
  // Receipts cannot link to a cost order.
  await expectReject(
    () => db.query(`
      select public.create_expense_voucher_draft(
        '${ORG_ID}','${BRANCH_ID}','receipt','CR-COST-BAD','2026-12-16','cash',
        '${CASH_BOX}',null,'EGP',1,250,null,null,'[]'::jsonb,'${ORDER}'::uuid,null
      )`),
    'receipt linked to cost order must be rejected',
    '22023',
  );
  const { rows } = await db.query(`
    select public.create_expense_voucher_draft(
      '${ORG_ID}','${BRANCH_ID}','payment','CP-COST-1','2026-12-16','cash',
      '${CASH_BOX}',null,'EGP',1,200,'REF-COST','machine maintenance','[]'::jsonb,'${ORDER}'::uuid,null
    ) as id
  `);
  const id = rows[0].id;
  // Draft header edit works for a cost-linked voucher without allocations.
  await db.exec(`select public.update_cash_document_draft_header('${id}','2026-12-16',250,'REF-COST','machine maintenance')`);
  await db.exec(`select public.approve_cash_document('${id}')`);
  await db.exec(`select public.post_cash_document('${id}')`);
  await asSuperuser(db);
  const doc = await db.query(`select status, journal_id, production_order_id, subcontract_job_id, amount from public.cash_documents where id='${id}'`);
  assert.equal(doc.rows[0].status, 'posted');
  assert.equal(doc.rows[0].production_order_id, ORDER);
  assert.equal(doc.rows[0].subcontract_job_id, null);
  assert.equal(Number(doc.rows[0].amount), 250);
  const lines = await db.query(`
    select account_code, debit, credit from public.journal_lines
    where journal_id='${doc.rows[0].journal_id}'
  `);
  const byCode = Object.fromEntries(lines.rows.map(row => [row.account_code, row]));
  assert.equal(Number(byCode['1310'].debit), 250, 'no receipts: full base amount to WIP');
  assert.equal(Number(byCode['1000'].credit), 250);
  assert.equal(lines.rows.length, 2);
  const costs = await db.query(`
    select cost_type, description, amount, journal_id, branch_id from public.production_cost_entries
    where production_order_id='${ORDER}'
  `);
  assert.equal(costs.rows.length, 1);
  assert.equal(costs.rows[0].cost_type, 'other');
  assert.match(costs.rows[0].description, /CP-COST-1/);
  assert.equal(Number(costs.rows[0].amount), 250);
  assert.equal(costs.rows[0].journal_id, doc.rows[0].journal_id);
  assert.equal(costs.rows[0].branch_id, BRANCH_ID);
  const journals = await db.query(`select count(*)::int as n from public.journals where journal_number like 'JV-CP-COST-1'`);
  assert.equal(journals.rows[0].n, 1);
  await asUser(db, USER_ID);
  const register = await db.query(`
    select production_order_id, production_order_number, subcontract_job_id
    from public.cash_voucher_register where id='${id}'
  `);
  assert.equal(register.rows[0].production_order_id, ORDER);
  assert.equal(register.rows[0].production_order_number, 'PO-COST-1');
  await expectReject(
    () => db.exec(`select public.edit_posted_cash_document('${id}',null,'${CASH_BOX}',null,null,'2026-12-16',260,null,'x','reason')`),
    'posted cost-linked voucher must not be editable',
    '22023',
  );
  await db.close();
});

test('cost-order voucher: mode exclusivity, clearing and production permission', async () => {
  const db = await openDb();
  const ORDER = randomUUID();
  const DRAFT_ORDER = randomUUID();
  const USER2 = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
    values ('${ORDER}','${ORG_ID}','${BRANCH_ID}','PO-COST-2','${PRODUCT_ID}',10,'in_progress'),
           ('${DRAFT_ORDER}','${ORG_ID}','${BRANCH_ID}','PO-COST-DRAFT','${PRODUCT_ID}',10,'draft');
    insert into auth.users(id,email) values ('${USER2}','treasury-only@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language) values ('${USER2}','Treasury Only','ar') on conflict (id) do nothing;
    insert into public.roles(code,name_ar,name_en) values ('dbtest_treasury_only','خزينة فقط','Treasury Only') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r join public.permissions p
      on p.code in ('treasury.manage','treasury.view','accounting.journal.create','accounting.journal.post')
    where r.code='dbtest_treasury_only' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select '${USER2}'::uuid,r.id from public.roles r where r.code='dbtest_treasury_only';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER2}','${BRANCH_ID}');
  `);
  await asUser(db, USER_ID);
  const allocations = JSON.stringify([{ account_id: SHIPPING_ID, allocated_amount: 120 }]);
  const { rows: normalRows } = await db.query(`
    select public.create_expense_voucher_draft(
      '${ORG_ID}','${BRANCH_ID}','payment','CP-COST-NORM','2026-12-16','cash',
      '${CASH_BOX}',null,'EGP',1,120,null,null,'${allocations}'::jsonb
    ) as id
  `);
  await expectReject(
    () => db.exec(`select public.set_cash_document_cost_order('${normalRows[0].id}','${ORDER}',null)`),
    'voucher with account allocations cannot switch to a cost order',
    '22023',
  );
  await expectReject(
    () => db.query(`
      select public.create_expense_voucher_draft(
        '${ORG_ID}','${BRANCH_ID}','payment','CP-COST-DRAFTORD','2026-12-16','cash',
        '${CASH_BOX}',null,'EGP',1,100,null,null,'[]'::jsonb,'${DRAFT_ORDER}'::uuid,null
      )`),
    'draft production order cannot receive costs',
    '22023',
  );
  await expectReject(
    () => db.query(`
      select public.create_expense_voucher_draft(
        '${ORG_ID}','${BRANCH_ID}','payment','CP-COST-BOTH','2026-12-16','cash',
        '${CASH_BOX}',null,'EGP',1,100,null,null,'[]'::jsonb,'${ORDER}'::uuid,'${ORDER}'::uuid
      )`),
    'both order types at once must be rejected',
    '22023',
  );
  const { rows: linkedRows } = await db.query(`
    select public.create_expense_voucher_draft(
      '${ORG_ID}','${BRANCH_ID}','payment','CP-COST-LINK','2026-12-16','cash',
      '${CASH_BOX}',null,'EGP',1,120,null,null,'[]'::jsonb,'${ORDER}'::uuid,null
    ) as id
  `);
  const linked = linkedRows[0].id;
  const matchAccounts = JSON.stringify([{ account_id: SHIPPING_ID, allocated_amount: 120 }]);
  await db.exec(`
    select public.update_cash_document_draft_match_multi('${linked}',null,'[]'::jsonb,'${matchAccounts}'::jsonb)
  `);
  const cleared = await db.query(`select production_order_id, subcontract_job_id, party_id from public.cash_documents where id='${linked}'`);
  assert.equal(cleared.rows[0].production_order_id, null);
  assert.equal(cleared.rows[0].subcontract_job_id, null);
  const alloc = await db.query(`select count(*)::int as n from public.cash_document_account_allocations where cash_document_id='${linked}'`);
  assert.equal(alloc.rows[0].n, 1);
  const { rows: secondRows } = await db.query(`
    select public.create_expense_voucher_draft(
      '${ORG_ID}','${BRANCH_ID}','payment','CP-COST-CLEAR','2026-12-16','cash',
      '${CASH_BOX}',null,'EGP',1,90,null,null,'[]'::jsonb,'${ORDER}'::uuid,null
    ) as id
  `);
  await db.exec(`select public.set_cash_document_cost_order('${secondRows[0].id}',null,null)`);
  const unlinked = await db.query(`select production_order_id from public.cash_documents where id='${secondRows[0].id}'`);
  assert.equal(unlinked.rows[0].production_order_id, null);
  // Treasury-only user cannot link an order to a voucher.
  await asUser(db, USER2);
  await expectReject(
    () => db.query(`
      select public.create_expense_voucher_draft(
        '${ORG_ID}','${BRANCH_ID}','payment','CP-COST-PERM','2026-12-16','cash',
        '${CASH_BOX}',null,'EGP',1,100,null,null,'[]'::jsonb,'${ORDER}'::uuid,null
      )`),
    'linking an order requires production.manage',
    '42501',
  );
  await db.close();
});

test('cost-order voucher: after-receipt split and stock layer revaluation', async () => {
  const db = await openDb();
  const ORDER = randomUUID();
  const RECEIPT = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
    values ('${ORDER}','${ORG_ID}','${BRANCH_ID}','PO-COST-SPLIT','${PRODUCT_ID}',10,'ready_to_receive');
    insert into public.production_receipts(id,production_order_id,product_id,warehouse_id,receipt_date,received_quantity,accepted_quantity,rejected_quantity,created_by)
    values ('${RECEIPT}','${ORDER}','${PRODUCT_ID}','${WAREHOUSE_ID}','2026-12-09',5,4,1,'${USER_ID}');
  `);
  await db.exec(`select set_config('request.jwt.claim.sub', '${USER_ID}', false)`);
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,production_order_id,production_receipt_id)
    values ('${ORG_ID}','${BRANCH_ID}','${WAREHOUSE_ID}','${PRODUCT_ID}','2026-12-09T00:00:00Z','production_receipt',4,0,50,'${USER_ID}',4,'piece',1,'${ORDER}','${RECEIPT}'),
           ('${ORG_ID}','${BRANCH_ID}','${WAREHOUSE_ID}','${PRODUCT_ID}','2026-12-11T00:00:00Z','sales_delivery',0,2,0,'${USER_ID}',2,'piece',1,null,null);
  `);
  await asUser(db, USER_ID);
  const { rows } = await db.query(`
    select public.create_expense_voucher_draft(
      '${ORG_ID}','${BRANCH_ID}','payment','CP-COST-SPLIT','2026-12-16','cash',
      '${CASH_BOX}',null,'EGP',1,100,'REF-SPLIT','late cost','[]'::jsonb,'${ORDER}'::uuid,null
    ) as id
  `);
  const id = rows[0].id;
  await db.exec(`select public.approve_cash_document('${id}')`);
  await db.exec(`select public.post_cash_document('${id}')`);
  await asSuperuser(db);
  const doc = await db.query(`select journal_id from public.cash_documents where id='${id}'`);
  const lines = await db.query(`
    select account_code, debit, credit from public.journal_lines where journal_id='${doc.rows[0].journal_id}'
  `);
  const byCode = Object.fromEntries(lines.rows.map(row => [row.account_code, row]));
  assert.equal(Number(byCode['1310'].debit), 50, 'unreceived remainder stays in WIP');
  assert.equal(Number(byCode['1320'].debit), 20, 'on-hand accepted units go to finished goods');
  assert.equal(Number(byCode['7300'].debit), 10, 'rejected units go to waste');
  assert.equal(Number(byCode['7350'].debit), 20, 'sold units go to late-cost variance');
  assert.equal(Number(byCode['1000'].credit), 100);
  const totals = lines.rows.reduce((acc, row) => ({
    debit: acc.debit + Number(row.debit), credit: acc.credit + Number(row.credit),
  }), { debit: 0, credit: 0 });
  assert.equal(totals.debit, totals.credit);
  assert.equal(totals.debit, 100);
  const movement = await db.query(`
    select unit_cost from public.stock_movements
    where production_order_id='${ORDER}' and movement_type='production_receipt'
  `);
  assert.equal(Number(movement.rows[0].unit_cost), 55, 'on-hand layer unit cost is revalued by delta * onhand / accepted');
  const cost = await db.query(`select amount, journal_id from public.production_cost_entries where production_order_id='${ORDER}'`);
  assert.equal(cost.rows.length, 1);
  assert.equal(Number(cost.rows[0].amount), 100);
  assert.equal(cost.rows[0].journal_id, doc.rows[0].journal_id);
  await db.close();
});

test('cost-order voucher: subcontract job payment capitalizes to the job ledger', async () => {
  const db = await openDb();
  const JOB = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.subcontract_jobs(id,organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,status)
    values ('${JOB}','${ORG_ID}','${BRANCH_ID}','JOB-COST-1','${SUPPLIER_ID}','${PRODUCT_ID}',5,'in_progress');
  `);
  await asUser(db, USER_ID);
  const { rows } = await db.query(`
    select public.create_expense_voucher_draft(
      '${ORG_ID}','${BRANCH_ID}','payment','CP-COST-SUB','2026-12-16','cash',
      '${CASH_BOX}',null,'EGP',1,300,'REF-SUB','outsourced dyeing','[]'::jsonb,null,'${JOB}'::uuid
    ) as id
  `);
  const id = rows[0].id;
  await db.exec(`select public.approve_cash_document('${id}')`);
  await db.exec(`select public.post_cash_document('${id}')`);
  await asSuperuser(db);
  const doc = await db.query(`select journal_id, subcontract_job_id, status from public.cash_documents where id='${id}'`);
  assert.equal(doc.rows[0].status, 'posted');
  assert.equal(doc.rows[0].subcontract_job_id, JOB);
  const lines = await db.query(`select account_code, debit, credit from public.journal_lines where journal_id='${doc.rows[0].journal_id}'`);
  const byCode = Object.fromEntries(lines.rows.map(row => [row.account_code, row]));
  assert.equal(Number(byCode['1310'].debit), 300);
  assert.equal(Number(byCode['1000'].credit), 300);
  const costs = await db.query(`select cost_type, description, amount, journal_id, branch_id from public.subcontract_job_costs where subcontract_job_id='${JOB}'`);
  assert.equal(costs.rows.length, 1);
  assert.equal(costs.rows[0].cost_type, 'other');
  assert.match(costs.rows[0].description, /CP-COST-SUB/);
  assert.equal(Number(costs.rows[0].amount), 300);
  assert.equal(costs.rows[0].journal_id, doc.rows[0].journal_id);
  assert.equal(costs.rows[0].branch_id, BRANCH_ID);
  const extra = await db.query(`select count(*)::int as n from public.journals where journal_number like 'JV-CP-COST-SUB'`);
  assert.equal(extra.rows[0].n, 1, 'cost trigger must not create a second journal');
  await db.close();
});

test('expense voucher: anon cannot execute the RPCs', async () => {
  const db = await createTestDb();
  const expense = await db.query(`
    select has_function_privilege(
      'anon',
      'public.create_expense_voucher_draft(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb,uuid,uuid)',
      'execute'
    ) as allowed
  `);
  assert.equal(expense.rows[0].allowed, false);
  const costOrder = await db.query(`
    select has_function_privilege(
      'anon',
      'public.set_cash_document_cost_order(uuid,uuid,uuid)',
      'execute'
    ) as allowed
  `);
  assert.equal(costOrder.rows[0].allowed, false);
  await db.close();
});
