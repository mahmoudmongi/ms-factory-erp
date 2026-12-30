import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb } from './harness.mjs';

const ORG_ID = randomUUID();
const BRANCH_ID = randomUUID();
const USER_ID = randomUUID();
const CASH_GL = randomUUID();
const REVENUE_GL = randomUUID();
const AR_GL = randomUUID();
const DISCOUNT_GL = randomUUID();
const CASH_BOX = randomUUID();
const CUSTOMER = randomUUID();
const FUND_JOURNAL = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','DISCTEST','اختبار الخصم','Discount Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','DISC','فرع الخصم','Discount Branch');
    insert into auth.users(id,email) values ('${USER_ID}','discount@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language)
    values ('${USER_ID}','Discount Tester','ar') on conflict (id) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('treasury.manage','إدارة الخزينة','Treasury manage') on conflict (code) do nothing;
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_discount','أمين خزينة خصم','Discount Teller') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_discount' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_ID}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_discount';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER_ID}','${BRANCH_ID}');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${CASH_GL}','${ORG_ID}','1000','نقدية','Cash','asset','debit'),
           ('${AR_GL}','${ORG_ID}','1200','عملاء','Receivable','asset','debit'),
           ('${DISCOUNT_GL}','${ORG_ID}','4110','خصومات مسموح بها','Sales discounts','revenue','debit'),
           ('${REVENUE_GL}','${ORG_ID}','4000','إيرادات','Revenue','revenue','credit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_ID}','CASH-DISC','خزينة الخصم','Discount Cash','EGP','${CASH_GL}');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','DISC-2026-12','2026-12-01','2026-12-31','open');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CUSTOMER}','${ORG_ID}','CUS-DISC','عميل الخصم','Discount Customer','customer');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${FUND_JOURNAL}','${ORG_ID}','${BRANCH_ID}','J-DISC-OPEN','2026-12-01','funding');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${FUND_JOURNAL}','1000','${CASH_GL}',10000,0,'EGP'),
           ('${FUND_JOURNAL}','4000','${REVENUE_GL}',0,10000,'EGP');
  `);
}

test('voucher-form discount is stored, applied on post, and posts sales discounts', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);
  const { rows: created } = await db.query(`
    select public.create_cash_document_draft(
      '${ORG_ID}','${BRANCH_ID}','receipt','CR-DISC-1','2026-12-20','${CUSTOMER}','cash',
      '${CASH_BOX}',null,'EGP',1,1000,null,null,'[]'::jsonb) as id`);
  const id = created[0].id;
  await db.exec(`select public.set_cash_document_discount('${id}',100)`);
  await db.exec(`select public.approve_cash_document('${id}')`);
  await db.exec(`select public.post_cash_document('${id}')`);

  const { rows: doc } = await db.query(
    `select status, discount_amount from public.cash_documents where id='${id}'`);
  assert.equal(doc[0].status, 'posted');
  assert.equal(Number(doc[0].discount_amount), 100, 'the entered discount is not doubled');

  const { rows: lines } = await db.query(`
    select jl.account_code, jl.debit, jl.credit
    from public.journal_lines jl
    join public.journals j on j.id = jl.journal_id
    where j.branch_id = '${BRANCH_ID}' and j.id <> '${FUND_JOURNAL}'
      and jl.account_code in ('1000','1200','4110')
    order by jl.account_code, jl.debit`);
  assert.deepEqual(
    lines.map(l => [l.account_code, Number(l.debit), Number(l.credit)]),
    [['1000', 1000, 0], ['1200', 0, 1000], ['1200', 0, 100], ['4110', 100, 0]],
    'cash 1000, receivable 1000 + discount 100, sales discount 100');
  await db.close();
});
