import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG = randomUUID();
const BRANCH = randomUUID();
const USER = randomUUID();
const PRODUCT = randomUUID();
const WH_A = randomUUID();
const WH_B = randomUUID();
const CONTRACTOR = randomUUID();
const ORDER = randomUUID();

async function openDb() {
  const db = await createTestDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en)
    values ('${ORG}','EXT-GUARD','اختبار مراحل','External stages test');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH}','${ORG}','EXT-GUARD','اختبار','Test branch');
    insert into auth.users(id,email) values ('${USER}','external-stage@test.local');
    insert into public.roles(code,name_ar,name_en)
    values ('external_stage_manager','مدير مراحل','External stage manager')
    on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='external_stage_manager' and p.code in ('production.manage')
    on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select '${USER}',id from public.roles where code='external_stage_manager';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER}','${BRANCH}');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CONTRACTOR}','${ORG}','EXT-CONT','مقاول','Contractor','subcontractor');
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG}','EXT-FG','منتج تام','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_A}','${BRANCH}','EXT-A','مخزن أ','Warehouse A','work_in_progress'),
           ('${WH_B}','${BRANCH}','EXT-B','مخزن ب','Warehouse B','work_in_progress');
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
    values ('${ORDER}','${ORG}','${BRANCH}','EXT-PO','${PRODUCT}',100,'released');
  `);
  return db;
}

test('production external stages enforce parent state, sequence, accepted custody, warehouse and upstream yield completion', async () => {
  const db = await openDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.production_operations(
      production_order_id,operation_code,name_ar,sequence_no,planned_quantity,status,operation_type,contractor_party_id
    ) values
      ('${ORDER}','EXT-1','المرحلة الأولى',1,100,'pending','external','${CONTRACTOR}'),
      ('${ORDER}','EXT-2','المرحلة الثانية',2,100,'pending','external','${CONTRACTOR}');
  `);
  const ids = (await db.query(`select id,sequence_no from public.production_operations where production_order_id='${ORDER}' order by sequence_no`)).rows;
  const first = ids[0].id;
  const second = ids[1].id;

  await asUser(db, USER);
  await expectReject(
    () => db.exec(`select public.dispatch_external_production_operation('${first}',1,'${WH_A}','2026-12-19',null)`),
    'released parent cannot dispatch external work before all materials are issued',
    '22023',
  );

  await asSuperuser(db);
  await db.exec(`update public.production_orders set status='ready_to_receive' where id='${ORDER}'`);
  await asUser(db, USER);
  await expectReject(
    () => db.exec(`select public.dispatch_external_production_operation('${second}',1,'${WH_A}','2026-12-19',null)`),
    'later stage cannot bypass pending predecessor',
    '22023',
  );

  await db.exec(`select public.dispatch_external_production_operation('${first}',100,'${WH_A}','2026-12-19',null)`);
  await db.exec(`select public.receive_external_production_operation('${first}',60,40,'${WH_A}',0,'EGP',1,'2026-12-19','accepted 60 rejected 40')`);

  await expectReject(
    () => db.exec(`select public.dispatch_external_production_operation('${second}',61,'${WH_A}','2026-12-19',null)`),
    'rejected output is excluded from downstream available custody',
    '23514',
  );
  await expectReject(
    () => db.exec(`select public.dispatch_external_production_operation('${second}',1,'${WH_B}','2026-12-19',null)`),
    'accepted output in another warehouse is not available here',
    '23514',
  );

  await db.exec(`select public.dispatch_external_production_operation('${second}',60,'${WH_A}','2026-12-19',null)`);
  await expectReject(
    () => db.exec(`select public.receive_external_production_operation('${second}',61,0,'${WH_A}',0,'EGP',1,'2026-12-19',null)`),
    'receipt cannot exceed outstanding dispatch',
    '23514',
  );
  await db.exec(`select public.receive_external_production_operation('${second}',60,0,'${WH_A}',0,'EGP',1,'2026-12-19',null)`);

  await asSuperuser(db);
  const states = (await db.query(`
    select sequence_no,status,sent_quantity,completed_quantity,rejected_quantity
    from public.production_operations where production_order_id='${ORDER}' order by sequence_no
  `)).rows;
  assert.equal(states[0].status,'completed');
  assert.equal(Number(states[0].completed_quantity),60);
  assert.equal(Number(states[0].rejected_quantity),40);
  assert.equal(states[1].status,'completed','downstream stage completes against actual upstream accepted yield, not its nominal plan');
  assert.equal(Number(states[1].sent_quantity),60);
  assert.equal(Number(states[1].completed_quantity),60);
  const txCount = (await db.query(`select count(*)::int n from public.production_operation_transactions where production_operation_id in ('${first}','${second}')`)).rows[0];
  assert.equal(txCount.n,4,'rejected attempts must not leave partial transactions');
  await db.close();
});
