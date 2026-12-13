import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG = randomUUID();
const BRANCH_A = randomUUID();
const BRANCH_B = randomUUID();
const USER_A = randomUUID();
const USER_B = randomUUID();
const PRODUCT = randomUUID();
const WAREHOUSE = randomUUID();
const CONTRACTOR = randomUUID();
const ORDER = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en) values ('${ORG}','OPS','عمليات','Operations');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_A}','${ORG}','A','أ','A'), ('${BRANCH_B}','${ORG}','B','ب','B');

    insert into auth.users(id,email) values
      ('${USER_A}','ops-a@dbtest.local'), ('${USER_B}','ops-b@dbtest.local');

    insert into public.roles(code,name_ar,name_en) values ('ops_manager','مدير إنتاج','Ops Manager')
      on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='ops_manager' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id,r.id from (values ('${USER_A}'::uuid),('${USER_B}'::uuid)) u(id)
    cross join public.roles r where r.code='ops_manager';
    insert into public.user_branch_access(user_id,branch_id) values
      ('${USER_A}','${BRANCH_A}'), ('${USER_B}','${BRANCH_B}');

    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CONTRACTOR}','${ORG}','CONT-1','مطرز','Embroidery Co','subcontractor');

    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG}','finished_good','منتج تام','Finished Good',true),
           ('${ORG}','raw_material','خام','Raw Material',true)
    on conflict (organization_id,code) do nothing;

    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG}','FG-1','منتج نهائي','finished_good','piece');

    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','FG','مخزن تام','Finished Goods','finished_goods');

    insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ORG}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${ORG}','2100','الموردون','Suppliers','liability','credit'),
           ('${ORG}','2210','تكاليف تصنيع مستحقة','Accrued Manufacturing Costs','liability','credit');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','OPS-2026-12','2026-12-01','2026-12-31','open');

    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
    values ('${ORDER}','${ORG}','${BRANCH_A}','PO-1','${PRODUCT}',100,'released');
  `);
}

async function openDb() {
  const db = await createTestDb();
  await seed(db);
  return db;
}

async function createOperation(db, code = 'EMBROIDERY') {
  await asUser(db, USER_A);
  const { rows } = await db.query(`
    select public.create_external_production_operation('${ORDER}', '${code}', 'تطريز', 'Embroidery', 1, 100, '${CONTRACTOR}', 'طباعة وتطريز')
  `);
  return rows[0].create_external_production_operation;
}

test('external operation: create, dispatch and receive embroidery stage with cost', async () => {
  const db = await openDb();
  const operationId = await createOperation(db);

  await asUser(db, USER_A);
  await db.exec(`select public.dispatch_external_production_operation('${operationId}', 60, '${WAREHOUSE}', '2026-12-09', 'إرسال لل développment')`);
  await db.exec(`select public.receive_external_production_operation('${operationId}', 55, 5, '${WAREHOUSE}', 500, 'EGP', 1, '2026-12-10', 'استلام')`);

  await asSuperuser(db);
  const partial = (await db.query(`select status,sent_quantity,completed_quantity,rejected_quantity from public.production_operations where id='${operationId}'`)).rows[0];
  assert.equal(partial.status, 'in_progress');
  assert.equal(Number(partial.completed_quantity), 55);
  assert.equal(Number(partial.rejected_quantity), 5);

  await asUser(db, USER_A);
  await db.exec(`select public.dispatch_external_production_operation('${operationId}', 40, '${WAREHOUSE}', '2026-12-11', null)`);
  await db.exec(`select public.receive_external_production_operation('${operationId}', 40, 0, '${WAREHOUSE}', 0, 'EGP', 1, '2026-12-12', null)`);

  await asSuperuser(db);
  const op = (await db.query(`select status,sent_quantity,completed_quantity,rejected_quantity from public.production_operations where id='${operationId}'`)).rows[0];
  assert.equal(op.status, 'completed');
  assert.equal(Number(op.sent_quantity), 100);
  assert.equal(Number(op.completed_quantity), 95);
  assert.equal(Number(op.rejected_quantity), 5);

  const cost = (await db.query(`select cost_type,amount from public.production_cost_entries where production_order_id='${ORDER}'`)).rows;
  assert.equal(cost.length, 1);
  assert.equal(cost[0].cost_type, 'outsourced_operation');
  assert.equal(Number(cost[0].amount), 500);
  await db.close();
});

test('external operation: cannot dispatch more than the planned quantity (SQLSTATE 23514)', async () => {
  const db = await openDb();
  const operationId = await createOperation(db, 'PRINT');
  await asUser(db, USER_A);
  await db.exec(`select public.dispatch_external_production_operation('${operationId}', 60, '${WAREHOUSE}', '2026-12-09', null)`);
  await expectReject(
    () => db.exec(`select public.dispatch_external_production_operation('${operationId}', 50, '${WAREHOUSE}', '2026-12-09', null)`),
    'over-dispatch must be rejected',
    '23514',
  );
  await db.close();
});

test('external operation: cannot receive more than the dispatched balance (SQLSTATE 23514)', async () => {
  const db = await openDb();
  const operationId = await createOperation(db);
  await asUser(db, USER_A);
  await db.exec(`select public.dispatch_external_production_operation('${operationId}', 40, '${WAREHOUSE}', '2026-12-09', null)`);
  await expectReject(
    () => db.exec(`select public.receive_external_production_operation('${operationId}', 41, 0, '${WAREHOUSE}', 100, 'EGP', 1, '2026-12-10', null)`),
    'over-receive must be rejected',
    '23514',
  );
  await db.close();
});

test('external operation: contractor must belong to the same organization (SQLSTATE 22023)', async () => {
  const db = await openDb();
  await asSuperuser(db);
  const otherOrg = randomUUID();
  const otherParty = randomUUID();
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en) values ('${otherOrg}','OTHER','أخرى','Other');
    insert into public.parties(id,organization_id,party_code,name_ar,party_kind)
    values ('${otherParty}','${otherOrg}','OTHER-1','طرف آخر','subcontractor');
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.create_external_production_operation('${ORDER}','PRINT2','طباعة','Print',2,10,'${otherParty}',null)`),
    'foreign contractor must be rejected',
    '22023',
  );
  await db.close();
});

test('RLS: external operation transactions are scoped to the order branch', async () => {
  const db = await openDb();
  const operationId = await createOperation(db);
  await asUser(db, USER_A);
  await db.exec(`select public.dispatch_external_production_operation('${operationId}', 20, '${WAREHOUSE}', '2026-12-09', null)`);

  await asUser(db, USER_B);
  const { rows } = await db.query(`select id from public.production_operation_transactions`);
  assert.equal(rows.length, 0, 'other branch must not see operation transactions');
  await db.close();
});
