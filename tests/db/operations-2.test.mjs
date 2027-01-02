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
    values ('${ORG}','1300','مخزون الخامات','Raw Materials','asset','debit'),
           ('${ORG}','1310','تحت التشغيل','WIP','asset','debit'),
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
  const operationId = rows[0].create_external_production_operation;
  // These tests exercise external-operation behavior, not material issue.
  // Put the parent in the valid post-issue state before dispatch.
  await asSuperuser(db);
  await db.exec(`update public.production_orders set status='ready_to_receive' where id='${ORDER}'`);
  return operationId;
}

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

test('production material issue: duplicate payload lines cannot exceed the remaining quantity and roll back atomically', async () => {
  const db = await openDb();
  const MATERIAL = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${MATERIAL}','${ORG}','RM-DUP','خامة مكررة','raw_material','piece');
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG}','${BRANCH_A}','${WAREHOUSE}','${MATERIAL}','2026-01-01','opening',100,0,10,'${USER_A}',100,'piece',1);
    insert into public.production_order_materials(production_order_id,material_product_id,unit_code,planned_quantity)
    values ('${ORDER}','${MATERIAL}','piece',40);
  `);
  const materialId = (await db.query(`select id from public.production_order_materials where production_order_id='${ORDER}' and material_product_id='${MATERIAL}'`)).rows[0].id;

  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.issue_production_materials_selected(
      '${ORDER}','${WAREHOUSE}',
      '[{"material_id":"${materialId}","quantity":25},{"material_id":"${materialId}","quantity":25}]'::jsonb
    )`),
    'duplicate payload lines whose total exceeds the planned remainder must be rejected',
    '23514',
  );

  await asSuperuser(db);
  const material = (await db.query(`select issued_quantity from public.production_order_materials where id='${materialId}'`)).rows[0];
  assert.equal(Number(material.issued_quantity), 0, 'the failed statement must roll back the first duplicate line');
  const movements = (await db.query(`select id from public.stock_movements where production_order_id='${ORDER}' and product_id='${MATERIAL}'`)).rows;
  assert.equal(movements.length, 0, 'no stock movement may survive a rejected duplicate payload');
  const order = (await db.query(`select status from public.production_orders where id='${ORDER}'`)).rows[0];
  assert.equal(order.status, 'released', 'a rejected duplicate payload must not advance the order');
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
  await asSuperuser(db);
  await db.exec(`update public.production_orders set status='ready_to_receive' where id='${ORDER}'`);
  await asUser(db, USER_A);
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

  // ready_to_receive stays editable: the plan is corrected after dispatch and
  // before the first output receipt.
  await db.exec(`update public.subcontract_jobs set status='ready_to_receive' where id='${JOB}'`);
  await asUser(db, USER_A);
  await db.exec(`select public.edit_subcontract_job_materials('${JOB}','[{"material_id":"${lineB.id}","planned_quantity":12}]'::jsonb,'جاهز')`);
  await asSuperuser(db);
  assert.equal(Number((await lineOf(MAT_B)).planned_quantity), 12, 'a ready_to_receive job still accepts a material plan change');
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

  // ready_to_receive stays editable until the first receipt is recorded.
  await db.exec(`update public.production_orders set status='ready_to_receive' where id='${ORDER}'`);
  await asUser(db, USER_A);
  await db.exec(`select public.edit_production_order_materials('${ORDER}','[{"material_id":"${lineB.id}","planned_quantity":12}]'::jsonb,'جاهز')`);
  await asSuperuser(db);
  assert.equal(Number((await lineOf(MAT_B)).planned_quantity), 12, 'a ready_to_receive order still accepts a material plan change');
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
