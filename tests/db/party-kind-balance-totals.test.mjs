import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

// Receivables and payables must follow the party kind, like the control accounts:
// a supplier with a debit (advance) balance is not money owed by a customer, and a
// customer with a credit balance is not money owed to a supplier. Regression for the
// owner-reported 5,674.98 supplier balance inside «مستحق من العملاء».

const ORG_ID = randomUUID();
const BRANCH_A = randomUUID();
const USER_A = randomUUID();
const USER_NO_PERM = randomUUID();
const CUSTOMER = randomUUID();
const CUSTOMER_CREDIT = randomUUID();
const SUPPLIER = randomUUID();
const BOTH = randomUUID();
const SUB = randomUUID();
const J = { a: randomUUID(), b: randomUUID(), c: randomUUID(), d: randomUUID(), e: randomUUID(), f: randomUUID(), g: randomUUID() };

async function openDb() {
  const db = await createTestDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','PBK','اختبار أرصدة الأطراف','Party Kind Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_A}','${ORG_ID}','A','فرع أ','Branch A');
    insert into auth.users(id,email) values ('${USER_A}','pbk@dbtest.local'),('${USER_NO_PERM}','pbk2@dbtest.local');
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_pbk','محاسب أرصدة','Balance Accountant') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_pbk' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_A}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_pbk';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER_A}','${BRANCH_A}');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${CUSTOMER}','${ORG_ID}','C-PBK','عميل','Customer','customer',0),
           ('${CUSTOMER_CREDIT}','${ORG_ID}','C2-PBK','عميل له رصيد دائن','Customer Credit','customer',0),
           ('${SUPPLIER}','${ORG_ID}','S-PBK','مورد له رصيد مدين','Supplier Debit','supplier',0),
           ('${BOTH}','${ORG_ID}','B-PBK','طرف مشترك','Both Party','both',0),
           ('${SUB}','${ORG_ID}','SUB-PBK','مصنع تشغيل','Subcontractor','subcontractor',0);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${J.a}','${ORG_ID}','${BRANCH_A}','J-PBK-1','2026-12-05','customer debit 400','posted'),
           ('${J.b}','${ORG_ID}','${BRANCH_A}','J-PBK-2','2026-12-05','customer credit 500','posted'),
           ('${J.c}','${ORG_ID}','${BRANCH_A}','J-PBK-3','2026-12-05','supplier debit 200','posted'),
           ('${J.d}','${ORG_ID}','${BRANCH_A}','J-PBK-4','2026-12-05','both credit 90','posted'),
           ('${J.e}','${ORG_ID}','${BRANCH_A}','J-PBK-5','2026-12-05','both debit 30','posted'),
           ('${J.f}','${ORG_ID}','${BRANCH_A}','J-PBK-6','2026-12-05','subcontractor credit 50','posted'),
           ('${J.g}','${ORG_ID}','${BRANCH_A}','J-PBK-7','2026-12-05','purchase discount 40','posted');
    insert into public.journal_lines(journal_id,account_code,debit,credit,currency_code,party_id)
    values ('${J.a}','1200',400,0,'EGP','${CUSTOMER}'),
           ('${J.b}','1200',0,500,'EGP','${CUSTOMER_CREDIT}'),
           ('${J.c}','2100',200,0,'EGP','${SUPPLIER}'),
           ('${J.d}','2100',0,90,'EGP','${BOTH}'),
           ('${J.e}','1200',30,0,'EGP','${BOTH}'),
           ('${J.f}','2100',0,50,'EGP','${SUB}'),
           -- A purchase-discount line carries the supplier for reporting, but it
           -- is not a settlement control line and must not move the payable.
           ('${J.g}','4910',0,40,'EGP','${SUPPLIER}'),
           -- offsetting suspense lines keep every marker journal balanced (the balance guard)
           ('${J.a}','3900',0,400,'EGP',null),
           ('${J.b}','3900',500,0,'EGP',null),
           ('${J.c}','3900',0,200,'EGP',null),
           ('${J.d}','3900',90,0,'EGP',null),
           ('${J.e}','3900',0,30,'EGP',null),
           ('${J.f}','3900',50,0,'EGP',null),
           ('${J.g}','3900',40,0,'EGP',null);
  `);
  return db;
}

test('party-kind balance totals exclude supplier debit balances from receivables', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  // Expected: receivables = customer 400 (supplier debit 200 ignored, customer
  // credit -500 ignored, both party is net credit -60); payables = both 60 +
  // subcontractor 50 - supplier advance 200 = -90 (the 2100 control balance).
  const { rows: totals } = await db.query(`select * from public.dashboard_party_balance_totals('${ORG_ID}','2026-12-31')`);
  assert.equal(Number(totals[0].receivables), 400);
  // The 40 purchase discount on the supplier is not a 2100 line: the payable
  // stays at the control-account figure, not -40 lower.
  const { rows: partyRows } = await db.query(`select * from public.party_balances('${ORG_ID}','2026-12-31') where party_id='${SUPPLIER}'`);
  assert.equal(Number(partyRows[0].balance), 200);
  assert.equal(Number(totals[0].payables), -90);
  // The dashboard card reads the same numbers through dashboard_receivables_display.
  const { rows: display } = await db.query(`select * from public.dashboard_receivables_display('${BRANCH_A}','2026-12-31')`);
  assert.equal(Number(display[0].result.receivables), 400);
  assert.equal(Number(display[0].result.payables), -90);
  assert.equal(Number(display[0].result.net), 490);
  await db.close();
});

test('party-kind balance totals reject callers without permission', async () => {
  const db = await openDb();
  await asUser(db, USER_NO_PERM);
  await expectReject(
    () => db.query(`select * from public.dashboard_party_balance_totals('${ORG_ID}','2026-12-31')`),
    'balance totals without permission', '42501');
  await db.close();
});
