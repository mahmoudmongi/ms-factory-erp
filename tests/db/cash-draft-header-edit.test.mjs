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
const SUPPLIER = randomUUID();
const FUND_JOURNAL = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','HDRTEST','اختبار رأس السند','Header Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','HDR','فرع رأس السند','Header Branch');
    insert into auth.users(id,email) values ('${USER_ID}','hdr@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language)
    values ('${USER_ID}','Header Tester','ar') on conflict (id) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('treasury.manage','إدارة الخزينة','Treasury manage') on conflict (code) do nothing;
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_header','أمين خزينة اختبار','Header Teller') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_header' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_ID}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_header';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER_ID}','${BRANCH_ID}');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${CASH_GL}','${ORG_ID}','1000','نقدية','Cash','asset','debit'),
           ('${REVENUE_GL}','${ORG_ID}','4000','إيرادات','Revenue','revenue','credit'),
           ('${AR_GL}','${ORG_ID}','1200','عملاء','Receivable','asset','debit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_ID}','CASH-HDR','خزينة اختبار','Test Cash','EGP','${CASH_GL}');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','HDR-2026-12','2026-12-01','2026-12-31','open');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CUSTOMER}','${ORG_ID}','CUS-HDR','عميل اختبار','Test Customer','customer'),
           ('${SUPPLIER}','${ORG_ID}','SUP-HDR','مورد اختبار','Test Supplier','supplier');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${FUND_JOURNAL}','${ORG_ID}','${BRANCH_ID}','J-HDR-OPEN','2026-12-01','funding');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${FUND_JOURNAL}','1000','${CASH_GL}',100000,0,'EGP'),
           ('${FUND_JOURNAL}','4000','${REVENUE_GL}',0,100000,'EGP');
  `);
}

async function draftReceipt(db, number, amount, allocations = '[]') {
  const { rows } = await db.query(`
    select public.create_cash_document_draft(
      '${ORG_ID}','${BRANCH_ID}','receipt','${number}','2026-12-20','${CUSTOMER}','cash',
      '${CASH_BOX}',null,'EGP',1,${amount},'REF-${number}','initial note','${allocations}'::jsonb
    ) as id
  `);
  return rows[0].id;
}

test('draft voucher: notes are editable before the voucher is matched to invoices', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);
  const id = await draftReceipt(db, 'CR-HDR-1', 5000);
  const { rows: before } = await db.query(
    `select count(*)::int as allocations from public.cash_document_allocations where cash_document_id='${id}'`);
  assert.equal(before[0].allocations, 0, 'draft starts unmatched');

  await db.exec(`select public.update_cash_document_draft_header('${id}','2026-12-20',5000,'REF-UPDATED','ملاحظة معدلة')`);

  const { rows } = await db.query(
    `select notes, reference_number, amount from public.cash_documents where id='${id}'`);
  assert.equal(rows[0].notes, 'ملاحظة معدلة');
  assert.equal(rows[0].reference_number, 'REF-UPDATED');
  assert.equal(Number(rows[0].amount), 5000);
  const { rows: audit } = await db.query(
    `select count(*)::int as events from public.audit_log
     where entity_id='${id}' and action='treasury.voucher.header.updated'`);
  assert.equal(audit[0].events, 1, 'the edit is audited');
  await db.close();
});

test('draft voucher: an unmatched draft may change its amount', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);
  const id = await draftReceipt(db, 'CR-HDR-2', 5000);
  await db.exec(`select public.update_cash_document_draft_header('${id}','2026-12-21',6500,null,'مبلغ معدل')`);
  const { rows } = await db.query(`select amount, document_date from public.cash_documents where id='${id}'`);
  assert.equal(Number(rows[0].amount), 6500);
  const shifted = new Date(rows[0].document_date);
  assert.equal(
    `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, '0')}-${String(shifted.getDate()).padStart(2, '0')}`,
    '2026-12-21',
  );
  await db.close();
});

test('draft voucher: a multi-account allocation still blocks an amount change', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);
  const id = await draftReceipt(db, 'CR-HDR-3', 5000);
  const { rows: accounts } = await db.query(
    `select id from public.chart_of_accounts where organization_id='${ORG_ID}' order by account_code limit 2`);
  await asSuperuser(db);
  await db.exec(`
    insert into public.cash_document_account_allocations(cash_document_id, account_id, allocated_amount)
    values ('${id}','${accounts[0].id}',3000), ('${id}','${accounts[1].id}',2000);
  `);
  await asUser(db, USER_ID);
  await expectReject(
    () => db.query(`select public.update_cash_document_draft_header('${id}','2026-12-20',7000,null,'مبلغ أكبر')`),
    'multi-account draft amount change',
    '23514',
  );
  await db.exec(`select public.update_cash_document_draft_header('${id}','2026-12-20',5000,null,'ملاحظة فقط')`);
  const { rows } = await db.query(`select notes, amount from public.cash_documents where id='${id}'`);
  assert.equal(rows[0].notes, 'ملاحظة فقط');
  assert.equal(Number(rows[0].amount), 5000);
  await db.close();
});
