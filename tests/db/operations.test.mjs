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
const RAW = randomUUID();
const SUPPLIER = randomUUID();
const CUSTOMER = randomUUID();
const OTHER_ORG = randomUUID();
const WAREHOUSE = randomUUID();
const WAREHOUSE_B = randomUUID();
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
    values ('${CONTRACTOR}','${ORG}','CONT-1','مطرز','Embroidery Co','subcontractor'),
           ('${SUPPLIER}','${ORG}','SUP-1','مورد اختبار','Test Supplier','supplier'),
           ('${CUSTOMER}','${ORG}','CUS-1','عميل اختبار','Test Customer','customer');

    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG}','finished_good','منتج تام','Finished Good',true),
           ('${ORG}','raw_material','خام','Raw Material',true)
    on conflict (organization_id,code) do nothing;

    insert into public.units_of_measure(code,name_ar,name_en)
    values ('M','متر','Meter') on conflict (code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG}','FG-1','منتج نهائي','finished_good','piece'),
           ('${RAW}','${ORG}','RM-1','خامة اختبار','raw_material','M');

    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','FG','مخزن تام','Finished Goods','finished_goods'),
           ('${WAREHOUSE_B}','${BRANCH_B}','FG-B','مخزن فرع ب','Branch B Warehouse','finished_goods');

    insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ORG}','1300','مخزون الخامات','Raw Materials','asset','debit'),
           ('${ORG}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${ORG}','2100','الموردون','Suppliers','liability','credit'),
           ('${ORG}','2210','تكاليف تصنيع مستحقة','Accrued Manufacturing Costs','liability','credit'),
           ('${ORG}','2240','مستحقات الشحن','Freight Payable','liability','credit'),
           ('${ORG}','4910','خصومات مشتريات مكتسبة','Purchase Discounts Received','income','credit');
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

test('external operation: stage cost is saved and received batches post their share to the production order cost', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const created = await db.query(`
    select public.create_external_production_operation(
      p_order_id => '${ORDER}', p_operation_code => 'STCOST', p_name_ar => 'تطريز بالتكلفة',
      p_name_en => 'Costed Embroidery', p_sequence_no => 1, p_planned_quantity => 100,
      p_contractor_party_id => '${CONTRACTOR}', p_service_notes => null,
      p_stage_unit_cost => 10, p_stage_discount => 100, p_stage_currency_code => 'EGP',
      p_stage_exchange_rate => 1
    )
  `);
  const operationId = created.rows[0].create_external_production_operation;
  const stored = (await db.query(`select stage_unit_cost,stage_discount,stage_currency_code,stage_exchange_rate from public.production_operations where id='${operationId}'`)).rows[0];
  assert.equal(Number(stored.stage_unit_cost), 10);
  assert.equal(Number(stored.stage_discount), 100);
  assert.equal(stored.stage_currency_code, 'EGP');
  assert.equal(Number(stored.stage_exchange_rate), 1);

  await db.exec(`select public.dispatch_external_production_operation('${operationId}', 100, '${WAREHOUSE}', '2026-12-09', null)`);
  await db.exec(`select public.receive_external_production_operation('${operationId}', 40, 5, '${WAREHOUSE}', null, 'EGP', 1, '2026-12-10', 'دفعة أولى')`);

  await asSuperuser(db);
  let costs = (await db.query(`select amount from public.production_cost_entries where production_order_id='${ORDER}' order by cost_date, amount`)).rows;
  assert.equal(costs.length, 1);
  assert.equal(Number(costs[0].amount), 360);

  await asUser(db, USER_A);
  await db.exec(`select public.receive_external_production_operation('${operationId}', 55, 0, '${WAREHOUSE}', null, 'EGP', 1, '2026-12-11', 'دفعة ثانية')`);

  await asSuperuser(db);
  costs = (await db.query(`select amount from public.production_cost_entries where production_order_id='${ORDER}' order by cost_date, amount`)).rows;
  assert.equal(costs.length, 2);
  assert.equal(Number(costs[1].amount), 495);
  const total = (await db.query(`select sum(amount)::numeric as total from public.production_cost_entries where production_order_id='${ORDER}'`)).rows[0];
  assert.equal(Number(total.total), 855);
  await db.close();
});

test('external operation: invalid stage cost is rejected (SQLSTATE 22023)', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.create_external_production_operation(
      p_order_id => '${ORDER}', p_operation_code => 'BADCOST', p_name_ar => 'خطأ', p_name_en => 'Bad',
      p_sequence_no => 1, p_planned_quantity => 10, p_contractor_party_id => '${CONTRACTOR}',
      p_stage_unit_cost => 10, p_stage_discount => 200, p_stage_currency_code => 'EGP', p_stage_exchange_rate => 1
    )`),
    'discount above stage total must be rejected',
    '22023',
  );
  await db.close();
});

test('external subcontract operation: stage cost is posted to the subcontract job cost ledger on receipt', async () => {
  const db = await openDb();
  const jobId = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.permissions(code,description_ar,description_en)
    values ('subcontracting.manage','إدارة التعهيد','Subcontract management') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='ops_manager' and p.code='subcontracting.manage' on conflict do nothing;
    insert into public.subcontract_jobs(id,organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,expected_return_date,status)
    values ('${jobId}','${ORG}','${BRANCH_A}','SC-COST-1','${CONTRACTOR}','${PRODUCT}',100,'2026-12-20','draft');
  `);
  await asUser(db, USER_A);
  const created = await db.query(`
    select public.create_external_subcontract_operation(
      p_job_id => '${jobId}', p_operation_code => 'SCSTAGE', p_name_ar => 'تشغيل لدى الغير',
      p_name_en => 'Outsourced Stage', p_sequence_no => 1, p_planned_quantity => 100,
      p_contractor_party_id => '${CONTRACTOR}', p_service_notes => null,
      p_stage_unit_cost => 12, p_stage_discount => 200, p_stage_currency_code => 'EGP',
      p_stage_exchange_rate => 1
    )
  `);
  const operationId = created.rows[0].create_external_subcontract_operation;
  const nextCreated = await db.query(`
    select public.create_external_subcontract_operation(
      p_job_id => '${jobId}', p_operation_code => 'SCSTAGE2', p_name_ar => 'مرحلة تالية',
      p_name_en => 'Next Stage', p_sequence_no => 2, p_planned_quantity => 100,
      p_contractor_party_id => '${CONTRACTOR}', p_service_notes => null,
      p_stage_unit_cost => 0, p_stage_discount => 0, p_stage_currency_code => 'EGP',
      p_stage_exchange_rate => 1
    )
  `);
  const nextOperationId = nextCreated.rows[0].create_external_subcontract_operation;
  await expectReject(
    () => db.exec(`select public.dispatch_subcontract_external_operation('${operationId}', 10, null, '2026-12-09', null)`),
    'draft subcontract job must not dispatch an external stage before material dispatch',
    '22023',
  );
  const draftStageTransactions = (await db.query(`select count(*)::int as count from public.production_operation_transactions where production_operation_id='${operationId}'`)).rows[0];
  const draftStageCustody = (await db.query(`select count(*)::int as count from public.subcontract_operation_custody_transactions where production_operation_id='${operationId}'`)).rows[0];
  assert.equal(draftStageTransactions.count, 0, 'draft-job rejection must not create an operation transaction');
  assert.equal(draftStageCustody.count, 0, 'draft-job rejection must not create a custody transaction');
  await asSuperuser(db);
  await db.exec(`update public.subcontract_jobs set status='in_progress' where id='${jobId}'`);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.dispatch_subcontract_external_operation('${nextOperationId}', 10, '${WAREHOUSE}', '2026-12-09', null)`),
    'later subcontract stage must wait until every previous stage is completed',
    '22023',
  );
  const nextStageTransactions = (await db.query(`select count(*)::int as count from public.production_operation_transactions where production_operation_id='${nextOperationId}'`)).rows[0];
  assert.equal(nextStageTransactions.count, 0, 'blocked later-stage dispatch must not create an operation transaction');
  const nextStageCustody = (await db.query(`select count(*)::int as count from public.subcontract_operation_custody_transactions where production_operation_id='${nextOperationId}'`)).rows[0];
  assert.equal(nextStageCustody.count, 0, 'blocked later-stage dispatch must not create a custody transaction');
  await expectReject(
    () => db.exec(`select public.dispatch_subcontract_external_operation('${operationId}', 50, '${WAREHOUSE}', '2026-12-09', null)`),
    'first subcontract stage must not select a company warehouse',
    '22023',
  );
  await db.exec(`select public.dispatch_subcontract_external_operation('${operationId}', 50, null, '2026-12-09', null)`);
  await db.exec(`select public.dispatch_subcontract_external_operation('${operationId}', 50, null, '2026-12-09', null)`);
  await db.exec(`select public.receive_subcontract_external_operation('${operationId}', 100, 0, '${WAREHOUSE}', null, 'EGP', 1, '2026-12-10', 'استلام المرحلة الأولى بالكامل')`);
  await db.exec(`select public.dispatch_subcontract_external_operation('${nextOperationId}', 50, '${WAREHOUSE}', '2026-12-11', null)`);

  await asSuperuser(db);
  const nextOp = (await db.query(`select status,sent_quantity,dispatch_warehouse_id from public.production_operations where id='${nextOperationId}'`)).rows[0];
  assert.equal(nextOp.status, 'in_progress');
  assert.equal(Number(nextOp.sent_quantity), 50);
  assert.equal(nextOp.dispatch_warehouse_id, WAREHOUSE, 'later stages must dispatch from the warehouse holding accepted prior-stage output');
  const cost = (await db.query(`select cost_type,amount from public.subcontract_job_costs where subcontract_job_id='${jobId}'`)).rows;
  assert.equal(cost.length, 1);
  assert.equal(cost[0].cost_type, 'outsourced_operation');
  assert.equal(Number(cost[0].amount), 1000);
  const op = (await db.query(`select stage_unit_cost,stage_discount from public.production_operations where id='${operationId}'`)).rows[0];
  assert.equal(Number(op.stage_unit_cost), 12);
  assert.equal(Number(op.stage_discount), 200);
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

test('production material issue: partial quantities per selected material line', async () => {
  const db = await openDb();
  const MATERIAL = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${MATERIAL}','${ORG}','RM-1','قماش','raw_material','piece');
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG}','${BRANCH_A}','${WAREHOUSE}','${MATERIAL}','2026-01-01','opening',15,0,10,'${USER_A}',15,'piece',1),
           ('${ORG}','${BRANCH_A}','${WAREHOUSE}','${MATERIAL}','2026-01-02','opening',85,0,20,'${USER_A}',85,'piece',1);
    insert into public.production_order_materials(production_order_id,material_product_id,unit_code,planned_quantity)
    values ('${ORDER}','${MATERIAL}','piece',40);
  `);
  const { rows } = await db.query(`select id from public.production_order_materials where production_order_id='${ORDER}'`);
  const materialId = rows[0].id;

  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.issue_production_materials_selected('${ORDER}','${WAREHOUSE_B}','[{"material_id":"${materialId}","quantity":15}]'::jsonb)`),
    'cross-branch issue warehouse must be rejected',
    '22023',
  );
  await asSuperuser(db);
  await db.exec(`update public.production_orders set status='draft' where id='${ORDER}'`);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.issue_production_materials_selected('${ORDER}','${WAREHOUSE}','[{"material_id":"${materialId}","quantity":15}]'::jsonb)`),
    'draft production order must not accept material issue',
    '22023',
  );
  await asSuperuser(db);
  await db.exec(`update public.production_orders set status='released' where id='${ORDER}'`);
  const untouched = (await db.query(`select issued_quantity from public.production_order_materials where id='${materialId}'`)).rows[0];
  assert.equal(Number(untouched.issued_quantity), 0, 'rejected attempts must not partially issue materials');
  const noMovement = (await db.query(`select count(*)::int as count from public.stock_movements where production_order_id='${ORDER}'`)).rows[0];
  assert.equal(noMovement.count, 0, 'rejected attempts must not create stock movements');

  await asUser(db, USER_A);
  await db.exec(`select public.issue_production_materials_selected('${ORDER}','${WAREHOUSE}','[{"material_id":"${materialId}","quantity":15}]'::jsonb)`);

  await asSuperuser(db);
  const material = (await db.query(`select issued_quantity from public.production_order_materials where id='${materialId}'`)).rows[0];
  assert.equal(Number(material.issued_quantity), 15, 'only the requested quantity is issued');
  const movements = (await db.query(`select quantity_out,unit_cost from public.stock_movements where production_order_id='${ORDER}' and product_id='${MATERIAL}'`)).rows;
  assert.equal(movements.length, 1, 'one stock issue movement per selected line');
  assert.equal(Number(movements[0].quantity_out), 15);
  assert.equal(Number(movements[0].unit_cost), 10);
  const order = (await db.query(`select status from public.production_orders where id='${ORDER}'`)).rows[0];
  assert.equal(order.status, 'in_progress');

  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.issue_production_materials_selected('${ORDER}','${WAREHOUSE}','[{"material_id":"${materialId}","quantity":30}]'::jsonb)`),
    'issue above the planned remaining must be rejected',
    '23514',
  );

  // A partially issued order stays in_progress; no usage recording is needed
  // because the full issued quantity capitalizes into the order cost.
  await asSuperuser(db);
  const stillOpen = (await db.query(`select status from public.production_orders where id='${ORDER}'`)).rows[0];
  assert.equal(stillOpen.status, 'in_progress', 'partially issued order stays in progress');

  // Issue the rest: the second FIFO batch costs 20, so unit_cost becomes the
  // weighted average (15*10 + 25*20) / 40 = 16.25 across both batches.
  await asUser(db, USER_A);
  await db.exec(`select public.issue_production_materials_selected('${ORDER}','${WAREHOUSE}','[{"material_id":"${materialId}","quantity":25}]'::jsonb)`);
  await asSuperuser(db);
  const fullyIssued = (await db.query(`select issued_quantity,unit_cost from public.production_order_materials where id='${materialId}'`)).rows[0];
  assert.equal(Number(fullyIssued.issued_quantity), 40);
  assert.equal(Number(fullyIssued.unit_cost), 16.25, 'unit cost is the weighted average across issue batches');

  // Full issue auto-completes the order: it becomes ready to receive.
  const ready = (await db.query(`select status from public.production_orders where id='${ORDER}'`)).rows[0];
  assert.equal(ready.status, 'ready_to_receive');
  await db.close();
});

test('production order materials edit: guarded planned changes, removals, additions and audit', async () => {
  const db = await openDb();
  const MAT_A = randomUUID(); const MAT_B = randomUUID(); const MAT_C = randomUUID(); const MAT_D = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit) values
      ('${MAT_A}','${ORG}','RM-A','قماش','raw_material','piece'),
      ('${MAT_B}','${ORG}','RM-B','بطانة','raw_material','piece'),
      ('${MAT_C}','${ORG}','RM-C','خيط','raw_material','piece'),
      ('${MAT_D}','${ORG}','RM-D','قماش رول','raw_material','meter');
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('meter','متر','Meter'),('roll','رول','Roll') on conflict (code) do nothing;
    insert into public.product_units(product_id,unit_code,conversion_to_base)
    values ('${MAT_D}','meter',1),('${MAT_D}','roll',10);
    insert into public.production_order_materials(production_order_id,material_product_id,unit_code,planned_quantity,issued_quantity,unit_cost)
    values ('${ORDER}','${MAT_A}','piece',40,0,0),
           ('${ORDER}','${MAT_B}','piece',10,5,8);
  `);
  const lineOf = async (productId) => (await db.query(`select id,planned_quantity,issued_quantity from public.production_order_materials where production_order_id='${ORDER}' and material_product_id='${productId}'`)).rows[0];
  const lineA = await lineOf(MAT_A); const lineB = await lineOf(MAT_B);

  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_production_order_materials('${ORDER}','[{"material_id":"${lineA.id}","planned_quantity":30}]'::jsonb,' ')`),
    'edit without a reason must be rejected', '22023');
  await expectReject(
    () => db.exec(`select public.edit_production_order_materials('${ORDER}','[{"material_id":"${lineB.id}","planned_quantity":3}]'::jsonb,'تقليل')`),
    'planned below issued must be rejected', '23514');
  await expectReject(
    () => db.exec(`select public.edit_production_order_materials('${ORDER}','[{"material_id":"${lineB.id}","remove":true}]'::jsonb,'حذف')`),
    'removing an issued line must be rejected', '23514');

  await db.exec(`select public.edit_production_order_materials('${ORDER}','[
    {"material_id":"${lineA.id}","planned_quantity":30},
    {"material_product_id":"${MAT_C}","planned_quantity":12,"unit_code":"piece","conversion_to_base":1}
  ]'::jsonb,'تعديل خطة الخامات')`);
  await asSuperuser(db);
  assert.equal(Number((await lineOf(MAT_A)).planned_quantity), 30, 'planned quantity updated');
  const addedC = await lineOf(MAT_C);
  assert.equal(Number(addedC.planned_quantity), 12, 'new material line added');
  assert.equal(Number(addedC.issued_quantity), 0);
  const audit = (await db.query(`select count(*) n from public.audit_log where action='production_order.materials_edited' and entity_id='${ORDER}'`)).rows[0];
  assert.equal(Number(audit.n), 1, 'materials edit is audited with before/after');

  // Removing a never-issued line works; the issued line stays untouched.
  await asUser(db, USER_A);
  await db.exec(`select public.edit_production_order_materials('${ORDER}','[{"material_id":"${lineA.id}","remove":true}]'::jsonb,'إلغاء الخامة')`);
  await asSuperuser(db);
  assert.equal(await lineOf(MAT_A), undefined, 'never-issued line removed');
  assert.equal(Number((await lineOf(MAT_B)).planned_quantity), 10);
  assert.equal(Number((await lineOf(MAT_B)).issued_quantity), 5);

  // A finished good (here also the order's own product) can never be a material.
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_production_order_materials('${ORDER}','[{"material_product_id":"${PRODUCT}","planned_quantity":5,"unit_code":"piece","conversion_to_base":1}]'::jsonb,'منتج تام')`),
    'finished good as material must be rejected', '23514');

  // Quantities entered in a non-base unit are stored converted to base:
  // 2 rolls x 10 m = 20 m planned.
  await db.exec(`select public.edit_production_order_materials('${ORDER}','[{"material_product_id":"${MAT_D}","planned_quantity":2,"unit_code":"roll","conversion_to_base":10}]'::jsonb,'إضافة قماش')`);
  await asSuperuser(db);
  const addedD = await lineOf(MAT_D);
  assert.equal(Number(addedD.planned_quantity), 20, 'planned quantity is stored in the base unit');
  const dRow = (await db.query(`select unit_code,source_unit_code,conversion_to_base from public.production_order_materials where id='${addedD.id}'`)).rows[0];
  assert.equal(dRow.unit_code, 'meter');
  assert.equal(dRow.source_unit_code, 'roll');
  assert.equal(Number(dRow.conversion_to_base), 10);

  // ready_to_receive is outside the editable status allowlist.
  await db.exec(`update public.production_orders set status='ready_to_receive' where id='${ORDER}'`);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_production_order_materials('${ORDER}','[{"material_id":"${lineB.id}","planned_quantity":12}]'::jsonb,'جاهز')`),
    'edit while ready_to_receive must be rejected', '22023');
  await asSuperuser(db);
  await db.exec(`update public.production_orders set status='in_progress' where id='${ORDER}'`);

  // Once output is received, materials are locked.
  await db.exec(`
    insert into public.production_receipts(production_order_id,product_id,warehouse_id,receipt_date,received_quantity,accepted_quantity)
    values ('${ORDER}','${PRODUCT}','${WAREHOUSE}','2026-12-10',1,1);
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_production_order_materials('${ORDER}','[{"material_id":"${lineB.id}","planned_quantity":12}]'::jsonb,'بعد الاستلام')`),
    'materials edit after receipt must be rejected', '22023');
  await db.close();
});

test('production order materials edit: lowering planned to the issued quantity completes the issue', async () => {
  const db = await openDb();
  const MATERIAL = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${MATERIAL}','${ORG}','RM-ST','خامة','raw_material','piece');
    insert into public.production_order_materials(production_order_id,material_product_id,unit_code,planned_quantity,issued_quantity,consumed_quantity,unit_cost)
    values ('${ORDER}','${MATERIAL}','piece',12,10,10,5);
    update public.production_orders set status='in_progress' where id='${ORDER}';
  `);
  const { rows } = await db.query(`select id from public.production_order_materials where production_order_id='${ORDER}'`);
  await asUser(db, USER_A);
  await db.exec(`select public.edit_production_order_materials('${ORDER}','[{"material_id":"${rows[0].id}","planned_quantity":10}]'::jsonb,'مطابقة المخطط للمصروف')`);
  await asSuperuser(db);
  const order = (await db.query(`select status from public.production_orders where id='${ORDER}'`)).rows[0];
  assert.equal(order.status, 'ready_to_receive', 'completed issue flips the order to ready_to_receive instead of stranding it');
  await db.close();
});

test('subcontract job materials edit: guarded planned changes, removals, additions and audit', async () => {
  const db = await openDb();
  const JOB = randomUUID(); const MAT_A = randomUUID(); const MAT_B = randomUUID(); const MAT_C = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('subcontracting.manage','إدارة التعهيد','Subcontracting manage') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='ops_manager' and p.code='subcontracting.manage' on conflict do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit) values
      ('${MAT_A}','${ORG}','SR-A','قماش','raw_material','piece'),
      ('${MAT_B}','${ORG}','SR-B','بطانة','raw_material','piece'),
      ('${MAT_C}','${ORG}','SR-C','خيط','raw_material','piece');
    insert into public.subcontract_jobs(id,organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,expected_return_date,status)
    values ('${JOB}','${ORG}','${BRANCH_A}','SJ-EDIT-1','${CONTRACTOR}','${PRODUCT}',100,'2026-12-20','in_progress');
    insert into public.subcontract_job_materials(subcontract_job_id,material_product_id,unit_code,planned_quantity,sent_quantity,consumed_quantity,unit_cost)
    values ('${JOB}','${MAT_A}','piece',40,0,0,0),
           ('${JOB}','${MAT_B}','piece',10,5,5,8);
  `);
  const lineOf = async (productId) => (await db.query(`select id,planned_quantity,sent_quantity from public.subcontract_job_materials where subcontract_job_id='${JOB}' and material_product_id='${productId}'`)).rows[0];
  const lineA = await lineOf(MAT_A); const lineB = await lineOf(MAT_B);

  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_subcontract_job_materials('${JOB}','[{"material_id":"${lineA.id}","planned_quantity":30}]'::jsonb,' ')`),
    'edit without a reason must be rejected', '22023');
  await expectReject(
    () => db.exec(`select public.edit_subcontract_job_materials('${JOB}','[{"material_id":"${lineB.id}","planned_quantity":3}]'::jsonb,'تقليل')`),
    'planned below dispatched must be rejected', '23514');
  await expectReject(
    () => db.exec(`select public.edit_subcontract_job_materials('${JOB}','[{"material_id":"${lineB.id}","remove":true}]'::jsonb,'حذف')`),
    'removing a dispatched line must be rejected', '23514');
  await expectReject(
    () => db.exec(`select public.edit_subcontract_job_materials('${JOB}','[{"material_product_id":"${PRODUCT}","planned_quantity":5,"unit_code":"piece","conversion_to_base":1}]'::jsonb,'منتج تام')`),
    'finished good as material must be rejected', '23514');

  await db.exec(`select public.edit_subcontract_job_materials('${JOB}','[
    {"material_id":"${lineA.id}","planned_quantity":30},
    {"material_product_id":"${MAT_C}","planned_quantity":12,"unit_code":"piece","conversion_to_base":1}
  ]'::jsonb,'تعديل خامات التعهيد')`);
  await asSuperuser(db);
  assert.equal(Number((await lineOf(MAT_A)).planned_quantity), 30, 'planned quantity updated');
  assert.equal(Number((await lineOf(MAT_C)).planned_quantity), 12, 'new material line added');
  const audit = (await db.query(`select count(*) n from public.audit_log where action='subcontract_job.materials_edited' and entity_id='${JOB}'`)).rows[0];
  assert.equal(Number(audit.n), 1, 'materials edit is audited with before/after');

  await asUser(db, USER_A);
  await db.exec(`select public.edit_subcontract_job_materials('${JOB}','[{"material_id":"${lineA.id}","remove":true}]'::jsonb,'إلغاء الخامة')`);
  await asSuperuser(db);
  assert.equal(await lineOf(MAT_A), undefined, 'never-dispatched line removed');
  assert.equal(Number((await lineOf(MAT_B)).sent_quantity), 5);

  await db.exec(`update public.subcontract_jobs set status='ready_to_receive' where id='${JOB}'`);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_subcontract_job_materials('${JOB}','[{"material_id":"${lineB.id}","planned_quantity":12}]'::jsonb,'جاهز')`),
    'edit while ready_to_receive must be rejected', '22023');
  await asSuperuser(db);
  await db.exec(`update public.subcontract_jobs set status='in_progress' where id='${JOB}'`);
  await db.exec(`
    insert into public.subcontract_job_receipts(subcontract_job_id,product_id,warehouse_id,receipt_date,received_quantity,accepted_quantity)
    values ('${JOB}','${PRODUCT}','${WAREHOUSE}','2026-12-10',1,1);
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_subcontract_job_materials('${JOB}','[{"material_id":"${lineB.id}","planned_quantity":12}]'::jsonb,'بعد الاستلام')`),
    'materials edit after receipt must be rejected', '22023');
  await db.close();
});

test('subcontract dispatch: full dispatch auto-completes the job with weighted-average cost', async () => {
  const db = await openDb();
  const JOB = randomUUID(); const MATERIAL = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('subcontracting.manage','إدارة التعهيد','Subcontracting manage') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='ops_manager' and p.code='subcontracting.manage' on conflict do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${MATERIAL}','${ORG}','SR-G','خامة','raw_material','piece');
    insert into public.subcontract_jobs(id,organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,expected_return_date,status)
    values ('${JOB}','${ORG}','${BRANCH_A}','SJ-GUARD-1','${CONTRACTOR}','${PRODUCT}',100,'2026-12-20','draft');
    insert into public.subcontract_job_materials(subcontract_job_id,material_product_id,unit_code,planned_quantity,unit_cost)
    values ('${JOB}','${MATERIAL}','piece',40,0);
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG}','${BRANCH_A}','${WAREHOUSE}','${MATERIAL}','2026-01-01','opening',15,0,10,'${USER_A}',15,'piece',1),
           ('${ORG}','${BRANCH_A}','${WAREHOUSE}','${MATERIAL}','2026-01-02','opening',85,0,20,'${USER_A}',85,'piece',1);
  `);

  // Reject a warehouse from another branch and a closed job before any
  // movement, transaction, or sent-quantity update is committed.
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.dispatch_subcontract_materials('${JOB}','${WAREHOUSE_B}')`),
    'cross-branch subcontract dispatch warehouse must be rejected',
    '22023',
  );
  await asSuperuser(db);
  let sentBefore = (await db.query(`select sent_quantity from public.subcontract_job_materials where subcontract_job_id='${JOB}'`)).rows[0];
  let movementsBefore = (await db.query(`select count(*)::int as count from public.stock_movements where subcontract_job_id='${JOB}'`)).rows[0];
  let transactionsBefore = (await db.query(`select count(*)::int as count from public.subcontract_job_material_transactions where subcontract_job_id='${JOB}'`)).rows[0];
  assert.equal(Number(sentBefore.sent_quantity), 0);
  assert.equal(movementsBefore.count, 0, 'invalid warehouse must not create stock movements');
  assert.equal(transactionsBefore.count, 0, 'invalid warehouse must not create subcontract material transactions');
  await db.exec(`update public.subcontract_jobs set status='completed' where id='${JOB}'`);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.dispatch_subcontract_materials('${JOB}','${WAREHOUSE}')`),
    'closed subcontract job must reject material dispatch',
    '22023',
  );
  await asSuperuser(db);
  sentBefore = (await db.query(`select sent_quantity from public.subcontract_job_materials where subcontract_job_id='${JOB}'`)).rows[0];
  movementsBefore = (await db.query(`select count(*)::int as count from public.stock_movements where subcontract_job_id='${JOB}'`)).rows[0];
  transactionsBefore = (await db.query(`select count(*)::int as count from public.subcontract_job_material_transactions where subcontract_job_id='${JOB}'`)).rows[0];
  assert.equal(Number(sentBefore.sent_quantity), 0, 'closed-job rejection must not update sent quantities');
  assert.equal(movementsBefore.count, 0, 'closed-job rejection must not create stock movements');
  assert.equal(transactionsBefore.count, 0, 'closed-job rejection must not create subcontract material transactions');
  await db.exec(`update public.subcontract_jobs set status='draft' where id='${JOB}'`);

  // Full dispatch sends every planned line and auto-completes the job; the
  // unit_cost becomes the weighted average across the FIFO batches:
  // (15*10 + 25*20) / 40 = 16.25.
  await asUser(db, USER_A);
  await db.exec(`select public.dispatch_subcontract_materials('${JOB}','${WAREHOUSE}')`);
  await asSuperuser(db);
  const job = (await db.query(`select status from public.subcontract_jobs where id='${JOB}'`)).rows[0];
  assert.equal(job.status, 'ready_to_receive', 'full dispatch auto-completes the job');
  const mat = (await db.query(`select sent_quantity,unit_cost from public.subcontract_job_materials where id=(select id from public.subcontract_job_materials where subcontract_job_id='${JOB}')`)).rows[0];
  assert.equal(Number(mat.sent_quantity), 40);
  assert.equal(Number(mat.unit_cost), 16.25, 'dispatch unit cost is the weighted average across FIFO batches');
  await db.close();
});

test('production output: full FIFO issue cost is capitalized after finalized quality inspection', async () => {
  const db = await openDb();
  const MATERIAL = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${MATERIAL}','${ORG}','RM-OUTPUT-1','قماش اختبار الاستلام','raw_material','piece');
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG}','${BRANCH_A}','${WAREHOUSE}','${MATERIAL}','2026-12-01','opening',15,0,10,'${USER_A}',15,'piece',1),
           ('${ORG}','${BRANCH_A}','${WAREHOUSE}','${MATERIAL}','2026-12-02','opening',85,0,20,'${USER_A}',85,'piece',1);
    insert into public.production_order_materials(production_order_id,material_product_id,unit_code,planned_quantity)
    values ('${ORDER}','${MATERIAL}','piece',40);
  `);
  const { rows } = await db.query(`select id from public.production_order_materials where production_order_id='${ORDER}'`);
  const materialId = rows[0].id;

  await asUser(db, USER_A);
  await db.exec(`select public.issue_production_materials_selected('${ORDER}','${WAREHOUSE}','[{"material_id":"${materialId}","quantity":15}]'::jsonb)`);
  await db.exec(`select public.issue_production_materials_selected('${ORDER}','${WAREHOUSE}','[{"material_id":"${materialId}","quantity":25}]'::jsonb)`);

  await asSuperuser(db);
  const material = (await db.query(`select issued_quantity,unit_cost from public.production_order_materials where id='${materialId}'`)).rows[0];
  assert.equal(Number(material.issued_quantity), 40);
  assert.equal(Number(material.unit_cost), 16.25, 'FIFO issue batches are weighted into the production order cost');
  const ready = (await db.query(`select status from public.production_orders where id='${ORDER}'`)).rows[0];
  assert.equal(ready.status, 'ready_to_receive', 'full material issue makes the order ready for quality inspection and receipt');

  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.receive_production_output('${ORDER}','${WAREHOUSE}',100,100,0,'2026-12-19','without inspection')`),
    'production receipt must require a matching finalized quality inspection',
    '23514',
  );

  const inspection = (await db.query(`
    select public.create_quality_inspection(
      'production_order','${ORDER}','QI-OUTPUT-1',100,'full','QA Inspector',now(),null,null,
      'full-issue costing regression test','[]'::jsonb
    ) as id
  `)).rows[0].id;
  await db.exec(`select public.finalize_quality_inspection('${inspection}',100,0,0,'all accepted')`);
  await db.exec(`select public.receive_production_output('${ORDER}','${WAREHOUSE}',100,100,0,'2026-12-19','accepted finished goods')`);

  await asSuperuser(db);
  const receipt = (await db.query(`select accepted_quantity,rejected_quantity,unit_cost from public.production_receipts where production_order_id='${ORDER}'`)).rows[0];
  assert.equal(Number(receipt.accepted_quantity), 100);
  assert.equal(Number(receipt.rejected_quantity), 0);
  assert.equal(Number(receipt.unit_cost), 6.5, '650 FIFO material cost is allocated over 100 planned finished units');
  const order = (await db.query(`select status,produced_quantity from public.production_orders where id='${ORDER}'`)).rows[0];
  assert.equal(order.status, 'completed');
  assert.equal(Number(order.produced_quantity), 100);
  const movements = (await db.query(`select movement_type,quantity_in,quantity_out from public.stock_movements where production_order_id='${ORDER}' order by movement_date,id`)).rows;
  assert.equal(movements.filter(row => row.movement_type === 'production_issue').length, 2);
  assert.equal(Number(movements.filter(row => row.movement_type === 'production_receipt')[0].quantity_in), 100);
  const legacyUsage = (await db.query(`select to_regprocedure('public.record_production_material_usage(uuid,jsonb)') as fn`)).rows[0].fn;
  assert.equal(legacyUsage, null, 'legacy manual material usage RPC remains retired');
  await db.close();
});

test('import logs enforce matching organization and branch scope', async () => {
  const db=await openDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en)
    values ('${OTHER_ORG}','OTHER-ORG','منشأة أخرى','Other Organization');
  `);
  await asUser(db,USER_A);
  await db.exec(`
    insert into public.import_logs(organization_id,branch_id,user_id,entity_type,file_name,total_rows,inserted_rows,failed_rows,status,details)
    values ('${ORG}','${BRANCH_A}','${USER_A}','products','valid.xlsx',1,1,0,'completed','{}'::jsonb);
  `);
  await expectReject(
    () => db.exec(`
      insert into public.import_logs(organization_id,branch_id,user_id,entity_type,file_name,total_rows,inserted_rows,failed_rows,status,details)
      values ('${OTHER_ORG}','${BRANCH_A}','${USER_A}','products','cross-org.xlsx',1,1,0,'completed','{}'::jsonb)
    `),
    'row-level security policy',
    '42501',
  );
  await asSuperuser(db);
  const rows=(await db.query(`select organization_id,branch_id,file_name from public.import_logs`)).rows;
  assert.equal(rows.length,1);
  assert.equal(rows[0].organization_id,ORG);
  assert.equal(rows[0].branch_id,BRANCH_A);
  await db.close();
});

test('manufacturing unit cost is editable only before receipt and accrues to WIP with a balanced journal', async () => {
  const db = await openDb();
  const MATERIAL = RAW;
  await asSuperuser(db);
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG}','${BRANCH_A}','${WAREHOUSE}','${MATERIAL}','2026-12-01','opening',100,0,5,'${USER_A}',100,'M',1);
    insert into public.production_order_materials(production_order_id,material_product_id,unit_code,planned_quantity,source_unit_code,conversion_to_base)
    values ('${ORDER}','${MATERIAL}','M',100,'M',1);
  `);
  const materialId=(await db.query(`select id from public.production_order_materials where production_order_id='${ORDER}'`)).rows[0].id;

  await asUser(db, USER_A);
  await db.exec(`select public.edit_production_order_unit_cost('${ORDER}',4,'before receipt regression test')`);
  const preReceiptCost=(await db.query(`select manufacturing_unit_cost from public.production_orders where id='${ORDER}'`)).rows[0];
  assert.equal(Number(preReceiptCost.manufacturing_unit_cost),4);
  await db.exec(`select public.issue_production_materials_selected('${ORDER}','${WAREHOUSE}','[{"material_id":"${materialId}","quantity":100}]'::jsonb)`);
  const inspection=(await db.query(`
    select public.create_quality_inspection(
      'production_order','${ORDER}','QI-MFG-COST-1',100,'full','QA Inspector',now(),null,null,
      'manufacturing unit cost regression test','[]'::jsonb
    ) as id
  `)).rows[0].id;
  await db.exec(`select public.finalize_quality_inspection('${inspection}',100,0,0,'all accepted')`);
  await db.exec(`select public.receive_production_output('${ORDER}','${WAREHOUSE}',100,100,0,'2026-12-19','manufacturing unit cost test')`);

  await expectReject(
    () => db.exec(`select public.edit_production_order_unit_cost('${ORDER}',5,'after receipt must fail')`),
    'Manufacturing unit cost cannot be edited after output receipt has started',
    '22023',
  );

  await asSuperuser(db);
  const receipt=(await db.query(`select unit_cost,manufacturing_cost_journal_id from public.production_receipts where production_order_id='${ORDER}'`)).rows[0];
  assert.equal(Number(receipt.unit_cost),9);
  assert.ok(receipt.manufacturing_cost_journal_id);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.reverse_journal('${receipt.manufacturing_cost_journal_id}','2026-12-19','generic reversal of manufacturing accrual must fail')`),
    'document-level correction workflow',
    '23514',
  );
  await asSuperuser(db);
  const lines=(await db.query(`
    select coa.account_code,sum(jl.debit) debit,sum(jl.credit) credit
    from public.journal_lines jl join public.chart_of_accounts coa on coa.id=jl.account_id
    where jl.journal_id='${receipt.manufacturing_cost_journal_id}' group by coa.account_code
  `)).rows;
  const byCode=Object.fromEntries(lines.map(row=>[row.account_code,row]));
  assert.equal(Number(byCode['1310']?.debit),400);
  assert.equal(Number(byCode['2210']?.credit),400);
  await db.close();
});

test('delivery-based sales return preserves invoice unit conversion and accepted base quantity', async () => {
  const db=await openDb();
  const ids={order:randomUUID(),delivery:randomUUID(),invoice:randomUUID(),orderLine:randomUUID(),deliveryLine:randomUUID(),invoiceLine:randomUUID(),allocation:randomUUID()};
  await asSuperuser(db);
  await db.exec(`
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,created_by)
    values
      ('${ids.order}','${ORG}','${BRANCH_A}','sales_order','SO-UNIT-1','2026-12-01','${CUSTOMER}','EGP',1,'posted','${USER_A}'),
      ('${ids.delivery}','${ORG}','${BRANCH_A}','sales_delivery','SD-UNIT-1','2026-12-02','${CUSTOMER}','EGP',1,'posted','${USER_A}'),
      ('${ids.invoice}','${ORG}','${BRANCH_A}','sales_invoice','SI-UNIT-1','2026-12-03','${CUSTOMER}','EGP',1,'posted','${USER_A}');
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base)
    values
      ('${ids.orderLine}','${ids.order}','${PRODUCT}',10,20,0,200,'BOX',12),
      ('${ids.invoiceLine}','${ids.invoice}','${PRODUCT}',10,20,0,200,'BOX',12);
    insert into public.sales_deliveries(id,organization_id,branch_id,sales_order_id,warehouse_id,delivery_number,delivery_date,status,created_by)
    values ('${ids.delivery}','${ORG}','${BRANCH_A}','${ids.order}','${WAREHOUSE}','SD-UNIT-1','2026-12-02','posted','${USER_A}');
    insert into public.sales_delivery_lines(id,delivery_id,sales_order_line_id,quantity)
    values ('${ids.deliveryLine}','${ids.delivery}','${ids.orderLine}',10);
    insert into public.sales_delivery_costs(sales_delivery_line_id,sales_delivery_id,quantity,unit_cost,total_cost)
    values ('${ids.deliveryLine}','${ids.delivery}',10,5,50);
    insert into public.sales_invoice_allocations(id,invoice_line_id,delivery_line_id,quantity,unit_cost)
    values ('${ids.allocation}','${ids.invoiceLine}','${ids.deliveryLine}',10,null);
    insert into public.sales_invoices(document_id,sales_order_id,journal_id,posted_at,warehouse_id)
    values ('${ids.invoice}','${ids.order}',null,now(),'${WAREHOUSE}');
  `);

  await asUser(db,USER_A);
  const returned=(await db.query(`
    select public.create_sales_return_draft(
      '${ids.invoice}','SR-UNIT-1','2026-12-19','${WAREHOUSE}',
      '[{"allocation_id":"${ids.allocation}","returned_quantity":4,"accepted_quantity":3,"rejected_quantity":1,"notes":"unit conversion regression"}]'::jsonb,
      'unit conversion regression','rollback test'
    ) as id
  `)).rows[0].id;
  await asSuperuser(db);
  const line=(await db.query(`select unit_code,conversion_to_base,base_quantity,returned_quantity,accepted_quantity,rejected_quantity,unit_cost,line_total from public.sales_return_lines where sales_return_id='${returned}'`)).rows[0];
  assert.equal(line.unit_code,'BOX');
  assert.equal(Number(line.conversion_to_base),12);
  assert.equal(Number(line.base_quantity),36);
  assert.equal(Number(line.returned_quantity),4);
  assert.equal(Number(line.accepted_quantity),3);
  assert.equal(Number(line.rejected_quantity),1);
  assert.equal(Number(line.unit_cost),5);
  assert.equal(Number(line.line_total),80);
  await db.close();
});

test('purchase invoice freight is capitalized and credited to the separate freight payable account', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const invoiceLines = JSON.stringify([{
    product_id: RAW,
    received_quantity: 10,
    accepted_quantity: 10,
    rejected_quantity: 0,
    unit_price: 10,
    discount_amount: 0,
    unit_code: 'M',
    conversion_to_base: 1,
  }]);
  const badFreight = JSON.stringify([{ description: 'Shipping', amount: 4 }]);
  await expectReject(
    () => db.query(`select public.create_purchase_invoice_one_step(
      '${ORG}','${BRANCH_A}','${SUPPLIER}','${WAREHOUSE}','PI-FREIGHT-BAD','2026-12-19','EGP',1,
      '${invoiceLines}'::jsonb,false,0,10,'${badFreight}'::jsonb
    )`),
    'freight line details must equal the freight header total',
    '22023',
  );
  await asSuperuser(db);
  assert.equal((await db.query(`select count(*)::int as n from public.documents where document_number='PI-FREIGHT-BAD'`)).rows[0].n, 0);

  await asUser(db, USER_A);
  const freightLines = JSON.stringify([
    { description: 'Shipping', amount: 4 },
    { description: 'Handling', amount: 6 },
  ]);
  const { rows } = await db.query(`select public.create_purchase_invoice_one_step(
    '${ORG}','${BRANCH_A}','${SUPPLIER}','${WAREHOUSE}','PI-FREIGHT-OK','2026-12-19','EGP',1,
    '${invoiceLines}'::jsonb,false,0,10,'${freightLines}'::jsonb
  ) as id`);
  const invoiceId = rows[0].id;
  await db.exec(`select public.post_purchase_invoice('${invoiceId}')`);

  await asSuperuser(db);
  const doc = (await db.query(`select freight_amount,status from public.documents where id='${invoiceId}'`)).rows[0];
  assert.equal(Number(doc.freight_amount), 10);
  assert.equal(doc.status, 'posted');
  assert.equal((await db.query(`select count(*)::int as n from public.purchase_invoice_freight_lines where document_id='${invoiceId}'`)).rows[0].n, 2);
  const allocation = (await db.query(`
    select a.unit_cost from public.purchase_invoice_allocations a
    join public.document_lines dl on dl.id=a.invoice_line_id where dl.document_id='${invoiceId}'
  `)).rows[0];
  assert.equal(Number(allocation.unit_cost), 11, 'freight is capitalized into the accepted inventory unit cost');
  assert.equal((await db.query(`select count(*)::int as n from public.stock_movements where source_document_id='${invoiceId}' and quantity_in=10 and unit_cost=11`)).rows[0].n, 1);

  const journalId = (await db.query(`select journal_id from public.purchase_invoices where document_id='${invoiceId}'`)).rows[0].journal_id;
  const journal = (await db.query(`
    select coa.account_code,coalesce(sum(jl.debit),0) debit,coalesce(sum(jl.credit),0) credit
    from public.journal_lines jl join public.chart_of_accounts coa on coa.id=jl.account_id
    where jl.journal_id='${journalId}' group by coa.account_code
  `)).rows;
  const byCode = Object.fromEntries(journal.map(row => [row.account_code, row]));
  assert.equal(Number(byCode['1300']?.debit), 110);
  assert.equal(Number(byCode['2100']?.credit), 100);
  assert.equal(Number(byCode['2240']?.credit), 10);
  const totalDebit = journal.reduce((sum,row) => sum + Number(row.debit), 0);
  const totalCredit = journal.reduce((sum,row) => sum + Number(row.credit), 0);
  assert.equal(totalDebit, totalCredit, 'freight payable journal must balance');

  // Header discount and freight must remain separate from supplier payable.
  const discounted=(await db.query(`select public.create_purchase_invoice_one_step(
    '${ORG}','${BRANCH_A}','${SUPPLIER}','${WAREHOUSE}','PI-FREIGHT-DISC','2026-12-19','EGP',1,
    '${invoiceLines}'::jsonb,false,5,10,'${JSON.stringify([{description:'Shipping',amount:10}])}'::jsonb
  ) as id`)).rows[0].id;
  await db.exec(`select public.post_purchase_invoice('${discounted}')`);
  const discountedJournal=(await db.query(`select journal_id from public.purchase_invoices where document_id='${discounted}'`)).rows[0].journal_id;
  const discountedLines=(await db.query(`
    select coa.account_code,coalesce(sum(jl.debit),0) debit,coalesce(sum(jl.credit),0) credit
    from public.journal_lines jl join public.chart_of_accounts coa on coa.id=jl.account_id
    where jl.journal_id='${discountedJournal}' group by coa.account_code
  `)).rows;
  const discountedByCode=Object.fromEntries(discountedLines.map(row=>[row.account_code,row]));
  const allocatedCost=(await db.query(`
    select sum(a.quantity*a.conversion_to_base*a.unit_cost) as cost
    from public.purchase_invoice_allocations a join public.document_lines dl on dl.id=a.invoice_line_id
    where dl.document_id='${discounted}'
  `)).rows[0];
  assert.equal(Number(discountedByCode['2100']?.credit),95);
  assert.equal(Number(discountedByCode['2240']?.credit),10);
  assert.equal(Number(discountedByCode['1300']?.debit),Number(allocatedCost.cost));
  assert.equal(
    discountedLines.reduce((sum,row)=>sum+Number(row.debit),0),
    discountedLines.reduce((sum,row)=>sum+Number(row.credit),0),
    'header discount and freight must not create an unbalanced journal',
  );
  await db.close();
});

test('legacy material usage RPCs are dropped (full-issue costing owns the cost path)', async () => {
  const db = await openDb();
  await asSuperuser(db);
  const prodExists = (await db.query(`select to_regprocedure('public.record_production_material_usage(uuid,jsonb)') as fn`)).rows[0].fn;
  const subExists = (await db.query(`select to_regprocedure('public.record_subcontract_material_usage(uuid,jsonb)') as fn`)).rows[0].fn;
  const prodImplExists = (await db.query(`select to_regprocedure('private.record_production_material_usage_impl(uuid,jsonb)') as fn`)).rows[0].fn;
  const subImplExists = (await db.query(`select to_regprocedure('private.record_subcontract_material_usage_impl(uuid,jsonb)') as fn`)).rows[0].fn;
  assert.equal(prodExists, null, 'public.record_production_material_usage must be dropped');
  assert.equal(subExists, null, 'public.record_subcontract_material_usage must be dropped');
  assert.equal(prodImplExists, null, 'private.record_production_material_usage_impl must be dropped');
  assert.equal(subImplExists, null, 'private.record_subcontract_material_usage_impl must be dropped');
  await db.close();
});
