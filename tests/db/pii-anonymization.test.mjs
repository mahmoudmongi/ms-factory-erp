import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createTestDb, asUser, asSuperuser, expectReject } from './harness.mjs';

// Owner-approved P3-5: personal data can be cleared on request, but a party or an
// employee keeps its id, its code and every financial link. The audit row records
// the reason and the field names — never the values that were cleared.

const ORG_ID = randomUUID();
const BRANCH_ID = randomUUID();
const MANAGER = randomUUID();
const VIEWER = randomUUID();
const PARTY_ID = randomUUID();
const EMPLOYEE_ID = randomUUID();
const DOCUMENT_ID = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','PIITEST','اختبار بيانات','PII Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','PII','فرع اختبار','PII Branch');
    insert into auth.users(id,email) values ('${MANAGER}','pii.manager@dbtest.local'),('${VIEWER}','pii.viewer@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language)
    values ('${MANAGER}','PII Manager','ar'),('${VIEWER}','PII Viewer','ar') on conflict (id) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('parties.manage','إدارة العملاء','Manage parties'),('hr.manage','إدارة الموظفين','Manage employees')
    on conflict (code) do nothing;
    insert into public.roles(code,name_ar,name_en) values ('dbtest_pii','مدير بيانات','PII Manager') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r join public.permissions p on p.code in ('parties.manage','hr.manage')
    where r.code='dbtest_pii' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${MANAGER}'::uuid)) u(id) cross join public.roles r where r.code='dbtest_pii';
    insert into public.user_branch_access(user_id,branch_id) values ('${MANAGER}','${BRANCH_ID}'),('${VIEWER}','${BRANCH_ID}');

    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,tax_number,phone,email,address,credit_limit)
    values ('${PARTY_ID}','${ORG_ID}','C-0042','أحمد محمد السيد','Ahmed Mohamed','customer','123456789','01001234567','ahmed@example.com','١٢ شارع النيل، القاهرة',50000);
    insert into public.hr_employees(id,organization_id,branch_id,employee_number,full_name_ar,full_name_en,phone,email,hire_date,employment_status,employment_type,monthly_salary,currency_code)
    values ('${EMPLOYEE_ID}','${ORG_ID}','${BRANCH_ID}','EMP-7','محمود عبد الله','Mahmoud Abdallah','01099887766','mahmoud@example.com','2024-01-01','active','full_time',12000,'EGP');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,currency_code,exchange_rate,status,party_id,tax_amount,freight_amount)
    values ('${DOCUMENT_ID}','${ORG_ID}','${BRANCH_ID}','sales_invoice','SI-0042','2026-01-05','EGP',1,'posted','${PARTY_ID}',1500,250);
  `);
}

test('an approved manager clears a party without touching its money or its documents', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, MANAGER);

  const result = await db.query(`select public.anonymize_party($1,'طلب العميل حذف بياناته') as r`, [PARTY_ID]);
  assert.equal(result.rows[0].r.already_anonymized, false);

  // verification reads run as superuser: the point is the stored state, not RLS
  await asSuperuser(db);
  const { rows } = await db.query(`
    select p.name_ar, p.name_en, p.phone, p.email, p.address, p.tax_number, p.is_active,
           p.party_code, p.credit_limit, p.anonymized_at, p.anonymization_reason,
           (select tax_amount from public.documents where id=$2) tax_amount,
           (select document_number from public.documents where id=$2) document_number,
           (select party_id from public.documents where id=$2) party_id
    from public.parties p where p.id=$1`, [PARTY_ID, DOCUMENT_ID]);
  const party = rows[0];
  for (const field of ['name_en', 'phone', 'email', 'address', 'tax_number']) {
    assert.equal(party[field], null, `${field} must be cleared`);
  }
  assert.match(party.name_ar, /طرف محذوف C-0042/, 'the name is replaced with a neutral label that keeps the code');
  assert.equal(party.is_active, false, 'an anonymized party must not be selectable on new documents');
  assert.equal(party.party_code, 'C-0042', 'the code stays: it is the ledger reference, not personal data');
  assert.equal(Number(party.credit_limit), 50000, 'credit limit is a financial figure and must not change');
  assert.ok(party.anonymized_at, 'the record is stamped');
  assert.equal(party.tax_amount, '1500.0000', 'the invoice tax figure is untouched');
  assert.equal(party.document_number, 'SI-0042', 'the invoice keeps its number');
  assert.equal(party.party_id, PARTY_ID, 'the invoice still points at the same party id');
});

test('the audit trail keeps the reason and the field names, never the values', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, MANAGER);
  await db.query(`select public.anonymize_party($1,'طلب العميل حذف بياناته')`, [PARTY_ID]);

  await asSuperuser(db);
  const { rows } = await db.query(`
    select before_data, after_data, action, actor_id from public.audit_log
    where entity_id = $1 and action = 'party.anonymized'`, [PARTY_ID]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].actor_id, MANAGER);
  assert.equal(rows[0].after_data.reason, 'طلب العميل حذف بياناته');
  assert.deepEqual(rows[0].before_data.cleared.sort(),
    ['address', 'email', 'name_ar', 'name_en', 'phone', 'tax_number']);
  const dump = JSON.stringify([rows[0].before_data, rows[0].after_data]);
  for (const secret of ['أحمد محمد', 'Ahmed', '01001234567', 'ahmed@example.com', '123456789']) {
    assert.ok(!dump.includes(secret), `the audit row must not store "${secret}"`);
  }
});

test('a second call is harmless and writes no second audit row', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, MANAGER);
  await db.query(`select public.anonymize_party($1,'طلب العميل حذف بياناته')`, [PARTY_ID]);
  const again = await db.query(`select public.anonymize_party($1,'طلب العميل حذف بياناته') as r`, [PARTY_ID]);
  assert.equal(again.rows[0].r.already_anonymized, true);
  await asSuperuser(db);
  const { rows } = await db.query(`select count(*)::int n from public.audit_log where action='party.anonymized' and entity_id=$1`, [PARTY_ID]);
  assert.equal(rows[0].n, 1);
});

test('a user without the permission, or a call without a written reason, is rejected', async () => {
  const db = await createTestDb();
  await seed(db);

  await asUser(db, VIEWER);
  await expectReject(() => db.query(`select public.anonymize_party($1,'طلب العميل حذف بياناته')`, [PARTY_ID]),
    'viewer anonymize', '42501');

  await asUser(db, MANAGER);
  await expectReject(() => db.query(`select public.anonymize_party($1,'حذف')`, [PARTY_ID]),
    'short reason', '22023');

  const { rows } = await db.query(`select phone from public.parties where id=$1`, [PARTY_ID]);
  assert.equal(rows[0].phone, '01001234567', 'a rejected call must change nothing');
});

test('an employee can be anonymized while payroll history stays linked', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, MANAGER);
  const result = await db.query(`select public.anonymize_employee($1,'انتهاء العلاقة وتصفية البيانات') as r`, [EMPLOYEE_ID]);
  assert.equal(result.rows[0].r.already_anonymized, false);

  await asSuperuser(db);
  const { rows } = await db.query(`
    select full_name_ar, full_name_en, phone, email, notes, employee_number,
           monthly_salary, hire_date, anonymized_at
    from public.hr_employees where id=$1`, [EMPLOYEE_ID]);
  const employee = rows[0];
  for (const field of ['full_name_en', 'phone', 'email', 'notes']) assert.equal(employee[field], null, `${field} cleared`);
  assert.match(employee.full_name_ar, /موظف محذوف EMP-7/);
  assert.equal(employee.employee_number, 'EMP-7');
  assert.equal(Number(employee.monthly_salary), 12000, 'salary history stays for payroll reconciliation');
  assert.ok(employee.hire_date, 'hire date stays: it is payroll data, not identity data');
  assert.ok(employee.anonymized_at);
});
