import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG_ID = randomUUID();
const BRANCH_ID = randomUUID();
const USER_ID = randomUUID();
const CASH_ID = randomUUID();
const SHIPPING_ID = randomUUID();
const MISC_ID = randomUUID();
const CONTROL_ID = randomUUID();
const CASH_BOX = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','EXPTEST','اختبار مصروف','Expense Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','EXP','فرع مصروف','Expense Branch');
    insert into auth.users(id,email) values ('${USER_ID}','expense@dbtest.local');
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
           ('${SHIPPING_ID}','${ORG_ID}','5100','شحن','Shipping','expense','debit'),
           ('${MISC_ID}','${ORG_ID}','5990','نثريات','Miscellaneous','expense','debit'),
           ('${CONTROL_ID}','${ORG_ID}','1200','عملاء','AR','asset','debit');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_ID}','CASH-EXP','خزينة مصروف','Expense Cash','EGP','${CASH_ID}');
  `);
}

async function openDb() {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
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

test('expense voucher: anon cannot execute the RPC', async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    select has_function_privilege(
      'anon',
      'public.create_expense_voucher_draft(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb)',
      'execute'
    ) as allowed
  `);
  assert.equal(rows[0].allowed, false);
  await db.close();
});
