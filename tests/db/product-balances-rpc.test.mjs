import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

// Parity + branch isolation for public.product_branch_balances
// (migration 20261215140000) against inventory_valuation quantities.

const ORG_ID = randomUUID();
const BRANCH_A = randomUUID();
const BRANCH_B = randomUUID();
const USER_A = randomUUID();
const PRODUCT = randomUUID();
const SERVICE = randomUUID();
const WH_A1 = randomUUID();
const WH_A2 = randomUUID();
const WH_B = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','PBLTEST','اختبار أرصدة','Balance Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_A}','${ORG_ID}','A','فرع أ','Branch A'),
           ('${BRANCH_B}','${ORG_ID}','B','فرع ب','Branch B');
    insert into auth.users(id,email) values ('${USER_A}','pbl@dbtest.local');
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_balances','محاسب أرصدة','Balance Accountant') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_balances' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_A}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_balances';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER_A}','${BRANCH_A}');
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true),
           ('${ORG_ID}','service','خدمة','Service',true)
    on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-PBL','منتج أرصدة','Balance Product','finished_good','piece'),
           ('${SERVICE}','${ORG_ID}','SV-PBL','خدمة أرصدة','Balance Service','service','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_A1}','${BRANCH_A}','WH-PBL1','مخزن أرصدة 1','Balance WH1','finished_goods'),
           ('${WH_A2}','${BRANCH_A}','WH-PBL2','مخزن أرصدة 2','Balance WH2','raw_materials'),
           ('${WH_B}','${BRANCH_B}','WH-PBLB','مخزن ب','Branch B WH','finished_goods');
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WH_A1}','${PRODUCT}','2026-12-01T10:00:00Z','purchase_in',10,0,5,'${USER_A}',10,'piece',1),
           ('${ORG_ID}','${BRANCH_A}','${WH_A1}','${PRODUCT}','2026-12-02T10:00:00Z','sales_out',0,3,5,'${USER_A}',3,'piece',1),
           ('${ORG_ID}','${BRANCH_A}','${WH_A2}','${PRODUCT}','2026-12-03T10:00:00Z','opening_balance',5,0,4,'${USER_A}',5,'piece',1),
           ('${ORG_ID}','${BRANCH_B}','${WH_B}','${PRODUCT}','2026-12-01T10:00:00Z','purchase_in',99,0,5,'${USER_A}',99,'piece',1),
           ('${ORG_ID}','${BRANCH_A}','${WH_A1}','${SERVICE}','2026-12-01T10:00:00Z','purchase_in',50,0,1,'${USER_A}',50,'piece',1);
  `);
}

async function openDb() {
  const db = await createTestDb();
  await seed(db);
  return db;
}

test('product balances RPC: branch quantities match inventory_valuation sums', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows } = await db.query(`select * from public.product_branch_balances('${BRANCH_A}')`);
  assert.equal(rows.length, 1, 'only the finished product of branch A (service excluded, branch B excluded)');
  assert.equal(rows[0].product_id, PRODUCT);
  assert.equal(Number(rows[0].quantity_on_hand), 12);

  // The valuation view is security_invoker over stock_movements, which the
  // authenticated role cannot grant-read directly in this fixture; compare
  // quantities as superuser (branch filter applied in the query itself).
  await asSuperuser(db);
  const { rows: viewRows } = await db.query(
    `select product_id, sum(quantity_on_hand) as qty from public.inventory_valuation where branch_id='${BRANCH_A}' group by product_id`);
  await asUser(db, USER_A);
  assert.equal(Number(viewRows.find(r => r.product_id === PRODUCT)?.qty), 12, 'view parity for branch A quantity');

  const { rows: scoped } = await db.query(
    `select * from public.product_branch_balances('${BRANCH_A}', array['${PRODUCT}']::uuid[])`);
  assert.equal(scoped.length, 1);
  assert.equal(Number(scoped[0].quantity_on_hand), 12);

  const { rows: serviceRows } = await db.query(
    `select * from public.product_branch_balances('${BRANCH_A}', array['${SERVICE}']::uuid[])`);
  assert.equal(serviceRows.length, 0, 'service products are excluded exactly like the valuation view');
  await db.close();
});

test('product balances RPC: cross-branch access and anon execution are rejected', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  await expectReject(
    () => db.query(`select * from public.product_branch_balances('${BRANCH_B}')`),
    'branch without access must be rejected', '42501');
  await asSuperuser(db);
  const { rows } = await db.query(
    `select has_function_privilege('anon','public.product_branch_balances(uuid,uuid[])','EXECUTE') as allowed`);
  assert.equal(rows[0].allowed, false);
  await db.close();
});
