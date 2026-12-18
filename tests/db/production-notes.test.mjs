import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG = randomUUID();
const BRANCH = randomUUID();
const USER = randomUUID();
const PRODUCT = randomUUID();
const MATERIAL = randomUUID();
const CONTRACTOR = randomUUID();
const BOM = randomUUID();

async function openDb() {
  const db = await createTestDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en) values ('${ORG}','NOTES','ملاحظات','Notes');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH}','${ORG}','A','أ','A');
    insert into auth.users(id,email) values ('${USER}','notes@dbtest.local');
    insert into public.roles(code,name_ar,name_en) values ('notes_manager','مدير ملاحظات','Notes Manager')
      on conflict (code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values
      ('production.manage','إدارة التصنيع الداخلي','Manage in-house manufacturing'),
      ('subcontracting.manage','إدارة التصنيع لدى الغير','Manage subcontracting')
      on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='notes_manager' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select '${USER}'::uuid,r.id from public.roles r where r.code='notes_manager';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER}','${BRANCH}');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CONTRACTOR}','${ORG}','CONT-1','مطرز','Embroidery Co','subcontractor');
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG}','finished_good','منتج تام','Finished Good',true),
           ('${ORG}','raw_material','خام','Raw Material',true)
    on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG}','FG-NOTES','منتج نهائي','finished_good','piece'),
           ('${MATERIAL}','${ORG}','RM-NOTES','خامة','raw_material','piece');
    insert into public.boms(id,product_id,version,output_quantity,is_active)
    values ('${BOM}','${PRODUCT}',1,1,true);
  `);
  return db;
}

test('production order and subcontract job RPCs store trimmed optional notes', async () => {
  const db = await openDb();
  await asUser(db, USER);

  const orderResult = await db.query(`
    select public.create_production_order_with_variant(
      p_organization_id => '${ORG}', p_branch_id => '${BRANCH}', p_order_number => 'MO-NOTES-1',
      p_product_id => '${PRODUCT}', p_variant_id => null, p_bom_id => '${BOM}',
      p_planned_quantity => 10, p_planned_start => '2026-12-18', p_planned_end => '2026-12-20',
      p_notes => '  طلب عميل عاجل  '
    ) as id
  `);
  const orderId = orderResult.rows[0].id;

  const blankOrderResult = await db.query(`
    select public.create_production_order(
      p_organization_id => '${ORG}', p_branch_id => '${BRANCH}', p_order_number => 'MO-NOTES-2',
      p_product_id => '${PRODUCT}', p_bom_id => '${BOM}', p_planned_quantity => 5,
      p_planned_start => '2026-12-18', p_planned_end => '2026-12-21', p_notes => '   '
    ) as id
  `);
  const blankOrderId = blankOrderResult.rows[0].id;

  const jobResult = await db.query(`
    select public.create_subcontract_job_with_variant(
      p_organization_id => '${ORG}', p_branch_id => '${BRANCH}', p_job_number => 'SC-NOTES-1',
      p_subcontractor_id => '${CONTRACTOR}', p_product_id => '${PRODUCT}', p_variant_id => null,
      p_planned_quantity => 8, p_expected_return_date => '2026-12-25',
      p_materials => '[{"material_product_id":"${MATERIAL}","quantity":4}]'::jsonb,
      p_notes => '  دفعة أولى  '
    ) as id
  `);
  const jobId = jobResult.rows[0].id;

  await expectReject(
    () => db.query(`
      select public.create_production_order_with_variant(
        p_organization_id => '${ORG}', p_branch_id => '${BRANCH}', p_order_number => 'MO-NOTES-3',
        p_product_id => '${PRODUCT}', p_variant_id => null, p_bom_id => '${BOM}',
        p_planned_quantity => 1, p_planned_start => null, p_planned_end => null,
        p_notes => repeat('x', 1001)
      )
    `),
    'production order notes over 1000 characters',
    '22023'
  );

  await expectReject(
    () => db.query(`
      select public.create_subcontract_job(
        p_organization_id => '${ORG}', p_branch_id => '${BRANCH}', p_job_number => 'SC-NOTES-2',
        p_subcontractor_id => '${CONTRACTOR}', p_product_id => '${PRODUCT}',
        p_planned_quantity => 1, p_expected_return_date => '2026-12-25',
        p_materials => '[{"material_product_id":"${MATERIAL}","quantity":1}]'::jsonb,
        p_notes => repeat('x', 1001)
      )
    `),
    'subcontract job notes over 1000 characters',
    '22023'
  );

  await asSuperuser(db);
  const order = (await db.query(`select notes from public.production_orders where id='${orderId}'`)).rows[0];
  const blankOrder = (await db.query(`select notes from public.production_orders where id='${blankOrderId}'`)).rows[0];
  const job = (await db.query(`select notes from public.subcontract_jobs where id='${jobId}'`)).rows[0];
  assert.equal(order.notes, 'طلب عميل عاجل');
  assert.equal(blankOrder.notes, null);
  assert.equal(job.notes, 'دفعة أولى');
  await db.close();
});
