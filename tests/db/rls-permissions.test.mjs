import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

// Permission-matrix parity for the semi-join SELECT policies + single-query
// has_permission (migration 20261215180000). Row visibility and direct
// has_permission probes are asserted for narrow/override/inactive users.

const ORG_ID = randomUUID();
const BRANCH_A = randomUUID();
const BRANCH_B = randomUUID();
const PRODUCT = randomUUID();
const WH_A = randomUUID();
const WH_B = randomUUID();
const CASH_BOX_A = randomUUID();
const CASH_BOX_B = randomUUID();
const CASH_ID = randomUUID();
const DOC_A = randomUUID();
const DOC_B = randomUUID();
const JOURNAL_A = randomUUID();
const JOURNAL_B = randomUUID();

const USERS = {
  allPerms: randomUUID(),
  salesOnly: randomUUID(),
  writeOverride: randomUUID(),
  readOverride: randomUUID(),
  noneOverride: randomUUID(),
  inactive: randomUUID(),
};

async function makeUser(db, { id, email, roleCode, perms, branches, overrides = [], active = true }) {
  await db.exec(`
    insert into auth.users(id,email) values ('${id}','${email}');
    insert into public.roles(code,name_ar,name_en) values ('${roleCode}','دور اختبار','Test Role')
      on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r join public.permissions p on p.code = any(array[${perms.map(p => `'${p}'`).join(',') || `'__none__'`}]::text[])
    where r.code='${roleCode}' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${id}'::uuid)) u(id) cross join public.roles r where r.code='${roleCode}';
    ${branches.map(b => `insert into public.user_branch_access(user_id,branch_id) values ('${id}','${b}');`).join('\n')}
    ${overrides.map(o => `insert into public.user_module_access(user_id,branch_id,module_code,access_level) values ('${id}',${o.branch ? `'${o.branch}'` : 'null'},'${o.module}','${o.level}');`).join('\n')}
    ${active ? '' : `update public.profiles set is_active=false where id='${id}';`}
  `);
}

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','RLSTEST','اختبار صلاحيات','RLS Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_A}','${ORG_ID}','A','فرع أ','Branch A'),
           ('${BRANCH_B}','${ORG_ID}','B','فرع ب','Branch B');
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-RLS','منتج صلاحيات','RLS Product','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_A}','${BRANCH_A}','WH-RLSA','مخزن أ','WH A','finished_goods'),
           ('${WH_B}','${BRANCH_B}','WH-RLSB','مخزن ب','WH B','finished_goods');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${CASH_ID}','${ORG_ID}','1000','نقدية','Cash','asset','debit');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX_A}','${BRANCH_A}','CASH-RLSA','خزينة أ','Cash A','EGP','${CASH_ID}'),
           ('${CASH_BOX_B}','${BRANCH_B}','CASH-RLSB','خزينة ب','Cash B','EGP','${CASH_ID}');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status)
    values ('${DOC_A}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-RLS-A','2026-12-05',null,'EGP',1,'posted'),
           ('${DOC_B}','${ORG_ID}','${BRANCH_B}','sales_invoice','SI-RLS-B','2026-12-05',null,'EGP',1,'posted');
    insert into public.document_lines(document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${DOC_A}','${PRODUCT}',1,100,0,100), ('${DOC_B}','${PRODUCT}',1,100,0,100);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL_A}','${ORG_ID}','${BRANCH_A}','J-RLS-A','2026-12-05','a','posted'),
           ('${JOURNAL_B}','${ORG_ID}','${BRANCH_B}','J-RLS-B','2026-12-05','b','posted');
    insert into public.journal_lines(journal_id,account_code,debit,credit,currency_code)
    values ('${JOURNAL_A}','1000',100,0,'EGP'), ('${JOURNAL_A}','3000',0,100,'EGP'),
           ('${JOURNAL_B}','1000',100,0,'EGP'), ('${JOURNAL_B}','3000',0,100,'EGP');
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WH_A}','${PRODUCT}','2026-12-01T10:00:00Z','purchase_in',10,0,5,10,'piece',1),
           ('${ORG_ID}','${BRANCH_B}','${WH_B}','${PRODUCT}','2026-12-01T10:00:00Z','purchase_in',20,0,5,20,'piece',1);
    insert into public.cash_documents(id,organization_id,branch_id,document_type,document_number,document_date,payment_method,cash_box_id,currency_code,exchange_rate,amount,status)
    values ('${randomUUID()}','${ORG_ID}','${BRANCH_A}','receipt','REC-RLS-A','2026-12-06','cash','${CASH_BOX_A}','EGP',1,50,'posted');
  `);
  await makeUser(db, { id: USERS.allPerms, email: 'all@dbtest.local', roleCode: 'rls_all', perms: [], branches: [BRANCH_A, BRANCH_B] });
  // all perms role: grant every permission code present
  await db.exec(`insert into public.role_permissions(role_id,permission_id) select r.id,p.id from public.roles r cross join public.permissions p where r.code='rls_all' on conflict do nothing;`);
  await makeUser(db, { id: USERS.salesOnly, email: 'sales@dbtest.local', roleCode: 'rls_sales', perms: ['sales.view'], branches: [BRANCH_A, BRANCH_B] });
  await makeUser(db, { id: USERS.writeOverride, email: 'write@dbtest.local', roleCode: 'rls_none', perms: [], branches: [BRANCH_A, BRANCH_B], overrides: [{ module: 'sales', level: 'write', branch: BRANCH_A }] });
  await makeUser(db, { id: USERS.readOverride, email: 'read@dbtest.local', roleCode: 'rls_postonly', perms: ['sales.post'], branches: [BRANCH_A, BRANCH_B], overrides: [{ module: 'sales', level: 'read', branch: null }] });
  await makeUser(db, { id: USERS.noneOverride, email: 'none@dbtest.local', roleCode: 'rls_sales2', perms: ['sales.view', 'sales.post'], branches: [BRANCH_A, BRANCH_B], overrides: [{ module: 'sales', level: 'none', branch: BRANCH_B }] });
  await makeUser(db, { id: USERS.inactive, email: 'inactive@dbtest.local', roleCode: 'rls_sales3', perms: ['sales.view'], branches: [BRANCH_A], active: false });
}

async function openDb() {
  const db = await createTestDb();
  await seed(db);
  return db;
}

async function docIds(db) {
  const { rows } = await db.query(`select id from public.documents order by document_number`);
  return rows.map(r => r.id);
}
async function probe(db, code, branch) {
  const { rows } = await db.query(`select private.has_permission('${code}','${branch}') as v`);
  return rows[0].v;
}

test('RLS semi-join policies: document visibility matrix', async () => {
  const db = await openDb();
  await asUser(db, USERS.allPerms);
  assert.deepEqual(await docIds(db), [DOC_A, DOC_B], 'all-perms user sees both branches');

  await asUser(db, USERS.salesOnly);
  assert.deepEqual(await docIds(db), [DOC_A, DOC_B], 'sales.view role sees both granted branches');
  assert.equal(await probe(db, 'sales.post', BRANCH_A), false, 'sales.view alone does not grant post');
  const { rows: jlRows } = await db.query(`select count(*)::int as c from public.journal_lines`);
  assert.equal(jlRows[0].c, 0, 'sales-only user cannot read journal lines (accounting/reports gate)');
  const { rows: smRows } = await db.query(`select count(*)::int as c from public.stock_movements`);
  assert.equal(smRows[0].c, 0, 'sales-only user cannot read stock movements (inventory gate)');

  await asUser(db, USERS.writeOverride);
  assert.equal(await probe(db, 'sales.post', BRANCH_A), true, 'write override grants any module code on its branch');
  assert.equal(await probe(db, 'sales.post', BRANCH_B), false, 'branch-scoped write override does not leak to branch B');
  assert.deepEqual(await docIds(db), [DOC_A]);

  await asUser(db, USERS.readOverride);
  assert.equal(await probe(db, 'sales.view', BRANCH_A), true, 'read override grants .view');
  assert.equal(await probe(db, 'sales.post', BRANCH_A), false, 'read override denies .post despite role grant');
  assert.deepEqual(await docIds(db), [DOC_A, DOC_B], 'read override (org-wide) still sees via sales.view in policy codes');

  await asUser(db, USERS.noneOverride);
  assert.equal(await probe(db, 'sales.view', BRANCH_B), false, 'none override denies branch B');
  assert.equal(await probe(db, 'sales.view', BRANCH_A), true, 'none override is branch-scoped, A unaffected');
  assert.deepEqual(await docIds(db), [DOC_A]);

  await asUser(db, USERS.inactive);
  assert.equal(await probe(db, 'sales.view', BRANCH_A), false, 'inactive profile has no permissions');
  assert.deepEqual(await docIds(db), []);
  await db.close();
});

test('RLS semi-join policies: journal lines and movements follow their module gates', async () => {
  const db = await openDb();
  await asUser(db, USERS.allPerms);
  const { rows: jl } = await db.query(`select count(*)::int as c from public.journal_lines`);
  assert.equal(jl[0].c, 4, 'all-perms user reads both journals, two balanced lines each');
  const { rows: sm } = await db.query(`select count(*)::int as c from public.stock_movements`);
  assert.equal(sm[0].c, 2);
  const { rows: cd } = await db.query(`select count(*)::int as c from public.cash_documents`);
  assert.equal(cd[0].c, 1);
  await db.close();
});

test('audit log is append-only for authenticated users', async () => {
  const db = await openDb();
  const AUDIT = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.audit_log(id,organization_id,branch_id,action,entity_type,entity_id,after_data)
    values ('${AUDIT}','${ORG_ID}','${BRANCH_A}','test.audit','test_entity','${randomUUID()}','{"v":1}'::jsonb)
  `);
  await asUser(db, USERS.allPerms);
  await expectReject(
    () => db.exec(`insert into public.audit_log(organization_id,branch_id,action,entity_type) values ('${ORG_ID}','${BRANCH_A}','forged','test_entity')`),
    'authenticated users must not insert audit rows directly',
    '42501',
  );
  await db.exec(`update public.audit_log set action='tampered' where id='${AUDIT}'`);
  await expectReject(
    () => db.exec(`delete from public.audit_log where id='${AUDIT}'`),
    'authenticated users must not delete audit rows',
    '42501',
  );
  await asSuperuser(db);
  const row = await db.query(`select action,after_data from public.audit_log where id='${AUDIT}'`);
  assert.equal(row.rows.length, 1, 'authenticated update/delete must not remove the audit row');
  assert.equal(row.rows[0].action, 'test.audit');
  assert.equal(row.rows[0].after_data.v, 1);
  await db.close();
});
